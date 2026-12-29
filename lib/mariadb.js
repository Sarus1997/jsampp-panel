// ควบคุม MariaDB แบบพกพา: สร้างข้อมูลครั้งแรก, เริ่ม/หยุด, ตั้งรหัสผ่าน root, และ API ให้สคริปต์ใช้
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { seriesOf, cmp } = require('./installer');

const isWin = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fwd = (p) => p.replace(/\\/g, '/');
const firstExisting = (base, rels) => rels.map((r) => path.join(base, r)).find((p) => fs.existsSync(p)) || null;

async function portFree(port) {
  // Windows can allow a loopback bind over another server's wildcard socket.
  // Check for an existing listener before starting or authenticating.
  if (!Number.isInteger(port) || port < 1 || port > 65535 || await canConnect(port, true)) return false;
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(port, process.platform === 'win32' ? '0.0.0.0' : '127.0.0.1');
  });
}
function canConnect(port, onTimeout = false) {
  return new Promise((res) => {
    const s = net.connect(port, '127.0.0.1');
    s.setTimeout(800, () => { s.destroy(); res(onTimeout); });
    s.once('connect', () => { s.destroy(); res(true); });
    s.once('error', () => res(false));
  });
}
function run(cmd, args, onLine, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, ...opts });
    const tail = [];
    const feed = (b) => b.toString().split(/\r?\n/).filter((l) => l.trim()).forEach((l) => { tail.push(l); if (tail.length > 25) tail.shift(); onLine?.(l); });
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    p.once('error', reject);
    p.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} จบด้วยรหัส ${code}\n${tail.join('\n')}`))));
  });
}

class MariaDb {
  // settings: อ็อบเจ็กต์ที่ main.js ถือไว้ (mariadbPort, mariadbPassword, mariadbBasedir) ; save(): บันทึก settings
  // resolveBase(): คืน { version, base } ของ MariaDB ที่ใช้งานอยู่ (อ่านใหม่ทุกครั้ง จึงสลับเวอร์ชันได้โดยไม่ต้องเปิดโปรแกรมใหม่)
  constructor({ settings, save, resolveBase, dataRoot, log, onChange }) {
    Object.assign(this, { settings, save, resolveBase, dataRoot, log, onChange });
    this.proc = null; this.starting = false; this.since = null; this.pools = new Map(); this.lastLines = [];
  }
  get port() { return Number(this.settings.mariadbPort) || 3306; }
  get dataDir() { return path.join(this.dataRoot, 'mariadb', 'data'); }
  get cfgFile() { return path.join(this.dataRoot, 'mariadb', 'my.ini'); }
  get running() { return !!this.proc && !this.starting; }

  async suggestPort(reserved = []) {
    if (this.running || this.starting || !this.installed() || await portFree(this.port)) return null;
    for (let port = 3307; port <= 3326; port++) {
      if (!reserved.includes(port) && await portFree(port)) return port;
    }
    return null;
  }

  active() {
    if (this.settings.mariadbBasedir) return { version: null, base: this.settings.mariadbBasedir, custom: true };
    return this.resolveBase?.() || null;
  }
  basedir() { return this.active()?.base || null; }
  version() { return this.active()?.version || null; }
  get stateFile() { return path.join(this.dataRoot, 'mariadb', 'jsampp-state.json'); }
  get backupsDir() { return path.join(this.dataRoot, 'mariadb', 'backups'); }
  readState() { try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch { return null; } }
  writeState(patch) {
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    fs.writeFileSync(this.stateFile, JSON.stringify({ ...(this.readState() || {}), ...patch, updated: new Date().toISOString() }, null, 2));
  }
  // ข้อมูลถูกอัปเกรดไปซีรีส์ที่ใหม่กว่าแล้ว ห้ามเปิดด้วยเวอร์ชันที่เก่ากว่า (ข้อมูลจะเสียหาย)
  downgradeBlocked(targetVersion = this.version()) {
    const st = this.readState();
    if (!st?.version || !targetVersion) return null;
    return cmp(seriesOf(st.version), seriesOf(targetVersion)) > 0 ? st.version : null;
  }
  bins(b = this.basedir()) {
    if (!b) return {};
    return {
      server: firstExisting(b, ['bin/mariadbd.exe', 'bin/mariadbd', 'sbin/mariadbd', 'bin/mysqld.exe', 'bin/mysqld', 'sbin/mysqld']),
      upgrade: firstExisting(b, ['bin/mariadb-upgrade.exe', 'bin/mariadb-upgrade', 'bin/mysql_upgrade.exe', 'bin/mysql_upgrade']),
      installDb: firstExisting(b, ['bin/mariadb-install-db.exe', 'bin/mysql_install_db.exe', 'bin/mariadb-install-db', 'scripts/mariadb-install-db', 'bin/mysql_install_db', 'scripts/mysql_install_db']),
    };
  }
  async verifyRuntime(base, version, needsUpgrade) {
    const { server, installDb, upgrade } = this.bins(base);
    if (!server || !installDb || (needsUpgrade && !upgrade))
      throw Error("Incomplete MariaDB runtime: " + version);
    const { stdout } = await require('node:util').promisify(require('node:child_process').execFile)(
      server, ['--no-defaults', '--version'], { windowsHide: true, timeout: 15000 }
    );
    if (!stdout.includes(version + '-MariaDB')) throw Error("Unexpected MariaDB version: " + version);
  }
  installed() { const x = this.bins(); return !!(x.server && x.installDb); }
  password() {
    if (!this.settings.mariadbPassword) { this.settings.mariadbPassword = crypto.randomBytes(15).toString('base64url'); this.save(); }
    return this.settings.mariadbPassword;
  }
  info() { return { host: '127.0.0.1', port: this.port, user: 'root', password: this.password() }; }

  // โปรไฟล์ RAM: settings.memoryProfile = auto | low | normal | high (มีผลเมื่อเริ่ม MariaDB ใหม่)
  memory() {
    const profiles = {
      low: { pool: '64M', connections: 20, tmp: '16M' },
      normal: { pool: '128M', connections: 60, tmp: '32M' },
      high: { pool: '512M', connections: 150, tmp: '64M' },
    };
    const auto = os.totalmem() < 6 * 1024 ** 3 ? 'low' : 'normal';
    const name = Object.hasOwn(profiles, this.settings.memoryProfile) ? this.settings.memoryProfile : auto;
    return { name, ...profiles[name] };
  }

  writeConfig() {
    const mem = this.memory();
    const lines = [
      '[mariadbd]',
      `basedir="${fwd(this.basedir())}"`,
      `datadir="${fwd(this.dataDir)}"`,
      `port=${this.port}`,
      'bind-address=127.0.0.1',
      'character-set-server=utf8mb4',
      'collation-server=utf8mb4_unicode_ci',
      `max_connections=${mem.connections}`,
      `innodb_buffer_pool_size=${mem.pool}`,
      `tmp_table_size=${mem.tmp}`,
      `max_heap_table_size=${mem.tmp}`,
    ];
    if (!isWin) lines.push(process.env.JSAMPP_MARIADB_TCP_ONLY === '1' ? 'socket=' : `socket=${fwd(path.join(os.tmpdir(), `jsadmin-mariadb-${this.port}.sock`))}`);
    fs.mkdirSync(path.dirname(this.cfgFile), { recursive: true });
    fs.writeFileSync(this.cfgFile, lines.join('\n') + '\n');
  }

  asRootArgs() { return !isWin && process.getuid?.() === 0 ? ['--user=root'] : []; }
  initialized() { return fs.existsSync(path.join(this.dataDir, 'mysql')); }

  async init() {
    if (this.initialized()) return;
    const { installDb } = this.bins();
    this.log('info', 'สร้างฐานข้อมูล MariaDB ครั้งแรก (อาจใช้เวลาครู่หนึ่ง) …');
    fs.mkdirSync(path.dirname(this.dataDir), { recursive: true });
    this.writeConfig();
    const onLine = (l) => this.log('info', `[mariadb-init] ${l}`);
    if (isWin) {
      await run(installDb, [`--datadir=${this.dataDir}`, `--password=${this.password()}`, `--port=${this.port}`], onLine);
    } else {
      fs.mkdirSync(this.dataDir, { recursive: true });
      await run(installDb, [`--defaults-file=${this.cfgFile}`, `--basedir=${this.basedir()}`, `--datadir=${this.dataDir}`,
        '--auth-root-authentication-method=normal', '--skip-test-db', ...this.asRootArgs()], onLine);
    }
  }

  async start() {
    if (this.proc) return;
    if (!this.installed()) throw new Error('ยังไม่ได้ติดตั้ง MariaDB');
    const blocked = this.downgradeBlocked();
    if (blocked) throw new Error(`ข้อมูลถูกอัปเกรดเป็น MariaDB ${blocked} แล้ว เปิดด้วยเวอร์ชัน ${this.version()} ที่เก่ากว่าไม่ได้ (ข้อมูลอาจเสียหาย) — เลือกเวอร์ชัน ${seriesOf(blocked)} ขึ้นไป หรือกู้คืนข้อมูลสำรองในโฟลเดอร์ ${this.backupsDir}`);
    if (this.starting) throw Error("MariaDB is already starting.");
    this.starting = true; this.onChange?.();
    try {
      if (!(await portFree(this.port))) throw new Error(`พอร์ต ${this.port} ถูกใช้งานอยู่ (อาจมี MySQL/MariaDB เปิดอยู่) ลองเปลี่ยนเลขพอร์ต`);
      if (fs.existsSync(path.join(path.dirname(this.dataDir), 'restore-in-progress.json')))
        throw Error("An interrupted restore needs attention. Select a verified snapshot in Updates.");
      const hadData = this.initialized();
      await this.init();
      this.writeConfig();
      const { server } = this.bins();
      const args = [`--defaults-file=${this.cfgFile}`, ...(isWin ? ['--console'] : []), ...this.asRootArgs()];
      this.lastLines = [];
      const p = spawn(server, args, { windowsHide: true });
      this.proc = p;
      const feed = (b) => b.toString().split(/\r?\n/).filter((l) => l.trim()).forEach((l) => {
        this.lastLines.push(l); if (this.lastLines.length > 25) this.lastLines.shift();
        if (this.starting && /Access denied for user|Aborted connection/.test(l)) return; // เกิดจากขั้นตอนตั้งรหัสผ่านตอนเริ่มครั้งแรก ไม่ใช่ปัญหา
        this.log(/\[ERROR\]/i.test(l) ? 'error' : /\[Warning\]/i.test(l) ? 'warn' : 'info', `[mariadb] ${l}`);
      });
      p.stdout.on('data', feed); p.stderr.on('data', feed);
      let exited = false;
      p.once('error', (e) => {
        this.log('error', `เปิด MariaDB ไม่ได้: ${e.message}`);
        // spawn ล้มเหลวจะไม่มี 'exit' ตามมา ต้องล้างสถานะเอง
        if (!p.pid) { exited = true; this.proc = null; this.lastLines.push(e.message); }
      });
      p.once('exit', (code) => { exited = true; this.proc = null; this.starting = false; this.since = null; this.closePools(); this.log('info', `MariaDB หยุดทำงาน (รหัส ${code})`); this.onChange?.(); });

      const deadline = Date.now() + 90000;
      while (Date.now() < deadline && !exited && !(await canConnect(this.port))) await sleep(400);
      if (exited || !(await canConnect(this.port))) {
        if (!exited) p.kill();
        throw new Error('MariaDB เริ่มไม่สำเร็จ\n' + this.lastLines.slice(-8).join('\n'));
      }
      await this.ensureRootPassword(!hadData && !isWin);
      await this.syncVersionState(hadData);
      this.starting = false; this.since = Date.now();
      this.log('info', `MariaDB พร้อมใช้งานที่ 127.0.0.1:${this.port} (ผู้ใช้ root)`);
    } catch (e) {
      this.starting = false;
      if (this.proc) {
        const failed = this.proc;
        try { failed.kill(); } catch { }
        await this.waitExit(failed, 10000);
      }
      this.onChange?.();
      throw e;
    }
    this.onChange?.();
  }

  // ตั้งรหัสผ่านให้ root ทุกบัญชี (localhost / 127.0.0.1 / ::1) ถ้ายังเป็นรหัสว่าง (Linux) — Windows ตั้งไว้แล้วตอนสร้าง
  async ensureRootPassword(initializing = false) {
    const mysql = require('mysql2/promise');
    const base = { host: '127.0.0.1', port: this.port, user: 'root', connectTimeout: 8000 };
    try { await (await mysql.createConnection({ ...base, password: this.password() })).end(); return; }
    catch (e) { if (!initializing || e.code !== 'ER_ACCESS_DENIED_ERROR') throw e; }
    const c = await mysql.createConnection({ ...base, password: '' });
    try {
      const [rows] = await c.query("SELECT Host FROM mysql.user WHERE User = 'root'");
      for (const { Host } of rows) await c.query(`ALTER USER 'root'@${c.escape(Host)} IDENTIFIED BY ${c.escape(this.password())}`);
      await c.query('FLUSH PRIVILEGES');
    } finally { await c.end(); }
    this.log('info', 'ตั้งรหัสผ่านผู้ใช้ root แล้ว');
  }

  // เทียบเวอร์ชันที่ใช้ตอนนี้กับเวอร์ชันที่เคยเปิดข้อมูลชุดนี้ ถ้าต่างกัน (เพิ่งอัปเดต) ให้รัน mariadb-upgrade ปรับตารางระบบ
  async syncVersionState(hadData) {
    const v = this.version();
    if (!v) return;                                   // ใช้ basedir ที่ตั้งเอง: ไม่ทราบเวอร์ชัน ข้ามไป
    const st = this.readState();
    if (!hadData || !st) { this.writeState({ version: v }); return; }   // ข้อมูลใหม่ หรือของเดิมก่อนมีระบบอัปเดต: ถือว่าตรงกับเวอร์ชันนี้
    if (st.version === v) return;
    this.log('info', `ตรวจพบเวอร์ชันใหม่ (${st.version} → ${v}) — กำลังปรับตารางระบบด้วย mariadb-upgrade …`);
    try {
      await this.upgradeTables();
      this.writeState({ version: v, upgradedFrom: st.version });
      this.log('info', `ปรับตารางระบบเป็น MariaDB ${v} เรียบร้อย`);
    } catch (e) {
      if (this.maintenance) throw e;
      // ไม่ล้มทั้งการเริ่ม: ฐานข้อมูลยังใช้งานได้ แต่จะลองใหม่ในครั้งหน้า
      this.log('warn', `mariadb-upgrade ไม่สำเร็จ (จะลองใหม่ครั้งหน้า): ${String(e.message).split('\n')[0]}`);
    }
  }
  async upgradeTables() {
    const { upgrade } = this.bins();
    if (!upgrade) throw new Error('ไม่พบ mariadb-upgrade ในเวอร์ชันนี้');
    await run(upgrade, ['--host=127.0.0.1', `--port=${this.port}`, '--user=root', '--force'],
      (l) => this.log('info', `[mariadb-upgrade] ${l}`), { env: { ...process.env, MYSQL_PWD: this.password() } });
  }

  waitExit(p, ms) {
    return new Promise((res) => { if (!this.proc) return res(true); const t = setTimeout(() => res(false), ms); p.once('exit', () => { clearTimeout(t); res(true); }); });
  }
  async stop({ gracefulOnly = false } = {}) {
    const p = this.proc;
    if (!p) return;
    this.closePools();
    try {   // ปิดอย่างสุภาพด้วยคำสั่ง SHUTDOWN เพื่อให้ InnoDB บันทึกข้อมูลครบ
      const c = await require('mysql2/promise').createConnection({ host: '127.0.0.1', port: this.port, user: 'root', password: this.password(), connectTimeout: 4000 });
      await c.query('SHUTDOWN').catch(() => { }); await c.end().catch(() => { });
    } catch { }
    if (!(await this.waitExit(p, 20000))) {
      if (gracefulOnly) throw Error("MariaDB did not shut down cleanly. Update cancelled.");
      p.kill();
      if (!(await this.waitExit(p, 10000))) p.kill('SIGKILL');
    }
  }

  /* ---------- API สำหรับสคริปต์ผู้ใช้ ---------- */
  pool(database) {
    const key = database || '';
    if (!this.pools.has(key)) {
      if (!this.running) throw new Error('MariaDB ยังไม่ได้เริ่ม กดปุ่ม "เริ่ม" ที่แถว MariaDB ในโปรแกรมก่อน');
      this.pools.set(key, require('mysql2/promise').createPool({
        host: '127.0.0.1', port: this.port, user: 'root', password: this.password(), database: database || undefined,
        waitForConnections: true, connectionLimit: 5, charset: 'utf8mb4', dateStrings: true,
      }));
    }
    return this.pools.get(key);
  }
  // พูลสำหรับหน้า DB Admin: ตัวเลขใหญ่/ทศนิยมคืนเป็นสตริง (ไม่เพี้ยน) และวันที่เป็นสตริง
  adminPool() {
    if (!this.running) throw new Error('MariaDB ยังไม่ได้เริ่ม กดปุ่ม "เริ่ม" ที่แถว MariaDB ในโปรแกรมก่อน แล้วโหลดหน้านี้ใหม่');
    if (!this.pools.has('\0admin')) {
      this.pools.set('\0admin', require('mysql2/promise').createPool({
        host: '127.0.0.1', port: this.port, user: 'root', password: this.password(),
        waitForConnections: true, connectionLimit: 5, charset: 'utf8mb4', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
      }));
    }
    return this.pools.get('\0admin');
  }
  // การเชื่อมต่อเดี่ยว (ใช้กับช่อง SQL ที่รันหลายคำสั่ง)
  connect(database, extra = {}) {
    if (!this.running) throw new Error('MariaDB ยังไม่ได้เริ่ม');
    return require('mysql2/promise').createConnection({
      host: '127.0.0.1', port: this.port, user: 'root', password: this.password(), database: database || undefined,
      charset: 'utf8mb4', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, ...extra,
    });
  }
  closePools() { for (const p of this.pools.values()) p.end().catch(() => { }); this.pools.clear(); }
  userApi() {
    const make = (db) => ({
      query: async (sql, params) => (await this.pool(db).query(sql, params))[0],
      pool: () => this.pool(db),
    });
    return { ...make(''), use: (db) => make(db), info: () => ({ host: '127.0.0.1', port: this.port, user: 'root' }) };
  }
}
module.exports = { MariaDb };
