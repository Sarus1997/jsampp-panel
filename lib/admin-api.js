// หลังบ้านของ DB Admin (เข้าที่ /jsadmin/) — จัดการ MariaDB ผ่านบัญชี root ของโปรแกรม
const fs = require('fs');
const { atomicJson } = require('./install-layout');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const mysqlLib = require('mysql2');

const qi = (s) => '`' + String(s).replace(/`/g, '``') + '`';
const SYSTEM_DBS = new Set(['information_schema', 'mysql', 'performance_schema', 'sys']);
const reservedAccounts = new Set(['root', 'public', 'mysql', 'mariadb.sys', 'mysql.sys', 'mysql.session', 'mysql.infoschema', 'debian-sys-maint', 'mariadb']);
function protectedAccount({user, host, role}) {
  return typeof user !== 'string' || !user.trim() || user !== user.trim() ||
    reservedAccounts.has(user.toLowerCase()) || typeof host !== 'string' ||
    !host.trim() || host !== host.trim() || role === 'Y';
}
function appDatabase(name) {
  needDb(name);
  if (name === '*' || SYSTEM_DBS.has(name.trim().toLowerCase())) throw Error('เลือกได้เฉพาะฐานข้อมูลที่ไม่ใช่ของระบบ');
  return name;
}
// In database-level grants MariaDB interprets _ and % as patterns.
function databaseTarget(name) {
  return qi(appDatabase(name).replace(/[_%]/g, c => '\\' + c)) + '.*';
}
async function mutableAccount(pool, user, host, creating = false) {
  if (protectedAccount({user, host})) throw Error('ห้ามแก้ไขบัญชีระบบหรือบทบาท');
  if (creating) return;
  const [account] = await objs(pool, 'SELECT User AS `user`, Host AS `host`, is_role AS `role` FROM mysql.user WHERE BINARY User = BINARY ? AND BINARY Host = BINARY ?', [user,host]);
  if (!account || protectedAccount(account)) throw Error('ไม่พบบัญชีที่แก้ไขได้');
}
async function applyReadScope(pool, body) {
  const {user, host, scope, selection} = body;
  if (!['all','selected','none'].includes(scope) || body.confirmReplace !== true) throw Error('โปรดยืนยันการแทนที่สิทธิ์เดิม');
  const dbs = (await objs(pool,'SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA'))
    .map(r=>r.name).filter(n=>!SYSTEM_DBS.has(n.toLowerCase()));
  const targets = new Set();
  if (scope === 'all') dbs.forEach(n=>targets.add(databaseTarget(n)));
  if (scope === 'selected') {
    if (!Array.isArray(selection)) throw Error('กรุณาเลือกข้อมูล');
    for (const {db, tables} of selection) {
      if (!dbs.includes(appDatabase(db))) throw Error('ไม่พบฐานข้อมูล');
      if (tables === null) targets.add(databaseTarget(db));
      else {
        if (!Array.isArray(tables) || !tables.length) throw Error('กรุณาเลือกตาราง');
        const available = new Set((await objs(pool,'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [db])).map(t=>t.name));
        for (const name of tables) {
          if (!available.has(name)) throw Error('ไม่พบตารางที่เลือก');
          targets.add(qi(db)+'.'+qi(name));
        }
      }
    }
  }
  if (scope !== 'none' && !targets.size) throw Error('กรุณาเลือกฐานข้อมูลหรือตารางอย่างน้อยหนึ่งรายการ');
  const account = [user,host];
  const inherited = await objs(pool, 'SELECT 1 FROM mysql.roles_mapping WHERE User=? AND Host=? UNION ALL SELECT 1 FROM mysql.proxies_priv WHERE User=? AND Host=?', [...account,...account]);
  if (inherited.length) throw Error('บัญชีนี้มีสิทธิ์ผ่านบทบาทหรือ PROXY จึงไม่สามารถแทนที่สิทธิ์โดยตรงได้');
  const publicGrants = await arrs(pool,'SHOW GRANTS FOR PUBLIC');
  if (JSON.stringify(publicGrants.map(r=>r[0])) !== JSON.stringify(body.publicGrants)) throw Error('สิทธิ์ PUBLIC เปลี่ยนไป โปรดเปิดหน้าต่างใหม่');
  // MariaDB privilege changes auto-commit. Validate first and fail closed.
  await pool.query('REVOKE ALL PRIVILEGES, GRANT OPTION FROM ?@?', account);
  try {
    for (const target of targets) await pool.query('GRANT SELECT ON '+target+' TO ?@?', account);
  } catch {
    throw Error('ถอนสิทธิ์เดิมแล้ว แต่ให้สิทธิ์ใหม่ไม่ครบ โปรดตรวจสอบสิทธิ์และลองอีกครั้ง');
  }
  return {ok:true, count:targets.size};
}
const PRIVS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX', 'REFERENCES', 'CREATE VIEW', 'SHOW VIEW', 'TRIGGER', 'EXECUTE', 'LOCK TABLES', 'CREATE TEMPORARY TABLES', 'EVENT', 'CREATE ROUTINE', 'ALTER ROUTINE', 'ALL PRIVILEGES']);
const OBJ_TYPES = new Set(['PROCEDURE', 'FUNCTION', 'TRIGGER', 'EVENT', 'VIEW']);
const STATIC_TYPE = { '.png': 'image/png', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const NO_KEY_TYPES = /blob|binary|json|geometry|point|polygon|linestring/i;

/* ---------- ระบบยืนยันตัวตน (ค่าตั้งต้น: root / root) ---------- */
const SESSION_TTL = 12 * 60 * 60 * 1000; // อายุ session 12 ชั่วโมง
const sessions = new Map();

// กันเดารหัสผ่าน: ผิด 5 ครั้งติดกันจะถูกล็อกชั่วคราว และนานขึ้นเรื่อยๆ (สูงสุด 15 นาที)
// เซิร์ฟเวอร์รับเฉพาะ localhost อยู่แล้ว จึงนับรวมทุกคำขอ ไม่แยกตาม IP
const LOGIN_FREE_TRIES = 5;
const loginGuard = { fails: 0, until: 0 };
function loginLockedFor() { return Math.max(0, loginGuard.until - Date.now()); }
function loginFailed() {
  loginGuard.fails++;
  if (loginGuard.fails >= LOGIN_FREE_TRIES) loginGuard.until = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (loginGuard.fails - LOGIN_FREE_TRIES));
}
const loginOk = () => { loginGuard.fails = 0; loginGuard.until = 0; };

// นโยบายรหัสผ่านใหม่
const WEAK = new Set(['root', 'password', '12345678', '123456789', 'password1', 'qwerty123', 'admin123', 'jsampp', 'jsadmin']);
function checkNewPassword(pw, current) {
  if (pw.length < 8) return 'รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร';
  if (WEAK.has(pw.toLowerCase())) return 'รหัสผ่านนี้เดาง่ายเกินไป เลือกรหัสอื่น';
  if (pw === current) return 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม';
  return null;
}
// ใช้ในแผงควบคุมเพื่อเตือนว่ายังใช้รหัสเริ่มต้น "root" อยู่
function isDefaultPassword(maria, adminDir) { return !readAuthRecord(authFilePath(maria, adminDir)); }

function authFilePath(maria, adminDir) {
  const base = maria?.dataRoot || path.dirname(adminDir);
  return path.join(base, 'admin-auth.json');
}
function readAuthRecord(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data && typeof data.hash === 'string' && typeof data.salt === 'string') return data;
  } catch { }
  return null;
}
async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = (await require('node:util').promisify(crypto.scrypt)(String(password), salt, 64)).toString('hex');
  return { salt, hash };
}
async function verifyPassword(password, record) {
  if (!record) return String(password) === 'root';
  const expected = Buffer.from(record.hash, 'hex');
  const actual = await require('node:util').promisify(crypto.scrypt)(String(password), record.salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}
function getSession(req) {
  const sid = parseCookies(req).jsadmin_sid;
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() > s.exp) { sessions.delete(sid); return null; }
  s.exp = Date.now() + SESSION_TTL;
  return { sid, ...s };
}
function pruneSessions() {
  const now = Date.now();
  for (const [k, v] of sessions) if (now > v.exp) sessions.delete(k);
}

const ser = (v) => {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return { blob: v.length };
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
};
// ค่าที่ส่งมาจากหน้าเว็บ: {__base64: "..."} = ไฟล์ที่อัปโหลดเข้าคอลัมน์ BLOB
const dec = (v) => (v && typeof v === 'object' && typeof v.__base64 === 'string' ? Buffer.from(v.__base64, 'base64') : v);
async function objs(pool, sql, params) { return (await pool.query(sql, params))[0]; }
async function arrs(pool, sql, params) { return (await pool.query({ sql, values: params, rowsAsArray: true }))[0]; }

function sendJson(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 100 * 1024 * 1024) { reject(new Error('ข้อมูลใหญ่เกินไป')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { reject(new Error('รูปแบบข้อมูลไม่ถูกต้อง')); } });
  });
}
const validDbName = (n) => typeof n === 'string' && /^[^\x00-\x1f`\\/.]{1,64}$/.test(n);
function needDb(n) { if (!validDbName(n)) throw new Error('ชื่อฐานข้อมูลไม่ถูกต้อง'); return n; }

async function requireTable(pool, db, table) {
  needDb(db);
  const r = (await objs(pool, 'SELECT TABLE_NAME name, TABLE_TYPE type, ENGINE engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [db, String(table)]))[0];
  if (!r) throw new Error(`ไม่พบตาราง '${table}' ในฐานข้อมูล '${db}'`);
  return r;
}
const columnsOf = (pool, db, table) => objs(pool,
  'SELECT COLUMN_NAME name, COLUMN_TYPE type, DATA_TYPE dataType, IS_NULLABLE = \'YES\' nullable, COLUMN_KEY `key`, COLUMN_DEFAULT dflt, EXTRA extra, COLLATION_NAME collation, COLUMN_COMMENT comment ' +
  'FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', [db, table])
  .then((rows) => rows.map((c) => ({ ...c, nullable: !!Number(c.nullable) })));

// คอลัมน์ที่ใช้ระบุแถว: primary key ถ้ามี ไม่งั้นใช้ทุกคอลัมน์ที่เทียบค่าได้
function keyColsOf(cols, isView) {
  if (isView) return [];
  const pk = cols.filter((c) => c.key === 'PRI').map((c) => c.name);
  return pk.length ? pk : cols.filter((c) => !NO_KEY_TYPES.test(c.dataType)).map((c) => c.name);
}
function whereKey(key, keyCols) {
  if (!keyCols.length) throw new Error('ตารางนี้แก้ไขรายแถวไม่ได้');
  const vals = [];
  const sql = keyCols.map((c) => {
    if (!key || !(c in key)) throw new Error('ไม่มีค่าที่ใช้ระบุแถว');
    vals.push(key[c]); return `${qi(c)} <=> ?`;
  }).join(' AND ');
  return { sql, vals };
}

// รวมผลลัพธ์ของ query แบบหลายคำสั่งให้เป็นรูปแบบเดียว
function normalize(rows, fields, max) {
  const multi = Array.isArray(fields) && fields.some((f) => Array.isArray(f) || f === undefined);
  const parts = multi ? rows.map((r, i) => [r, fields[i]]) : [[rows, fields]];
  return parts.map(([r, f]) => {
    if (Array.isArray(r) && f) {
      return { columns: f.map((x) => x.name), total: r.length, truncated: r.length > max, rows: r.slice(0, max).map((row) => row.map(ser)) };
    }
    return { affectedRows: Number(r.affectedRows || 0), insertId: String(r.insertId || 0), info: r.info || '' };
  });
}

/* ---------- ส่งออก ---------- */
const xe = (s) => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const sqlVal = (v) => mysqlLib.escape(v !== null && typeof v === 'object' && !Buffer.isBuffer(v) ? JSON.stringify(v) : v);

async function baseTables(pool, db, only) {
  const list = await objs(pool, 'SELECT TABLE_NAME name, TABLE_TYPE type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [db]);
  return { all: list, tables: list.filter((t) => t.type === 'BASE TABLE' && (!only || only.includes(t.name))) };
}
async function eachPage(pool, db, table, size, fn) {
  const cols = await columnsOf(pool, db, table);
  const pk = cols.filter((c) => c.key === 'PRI').map((c) => qi(c.name));
  const order = pk.length ? ` ORDER BY ${pk.join(', ')}` : '';
  for (let off = 0; ; off += size) {
    const data = await arrs(pool, `SELECT * FROM ${qi(db)}.${qi(table)}${order} LIMIT ${size} OFFSET ${off}`);
    if (data.length) await fn(data, cols);
    if (data.length < size) break;
  }
}
async function dumpSql(pool, db, o, write) {
  write(`-- JSAdmin dump\n-- ฐานข้อมูล: ${db}\n-- เวลา: ${new Date().toISOString()}\n\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n\n`);
  if (o.useDb) write(`CREATE DATABASE IF NOT EXISTS ${qi(db)} /*!40100 DEFAULT CHARACTER SET utf8mb4 */;\nUSE ${qi(db)};\n\n`);
  const { all, tables } = await baseTables(pool, db, o.tables);
  for (const t of tables) {
    if (o.content !== 'data') {
      let create = (await objs(pool, `SHOW CREATE TABLE ${qi(db)}.${qi(t.name)}`))[0]['Create Table'];
      if (o.drop) write(`DROP TABLE IF EXISTS ${qi(t.name)};\n`); else create = create.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ');
      write(create + ';\n\n');
    }
    if (o.content !== 'structure') {
      await eachPage(pool, db, t.name, 500, (data) => {
        write(`INSERT INTO ${qi(t.name)} VALUES\n${data.map((r) => '(' + r.map(sqlVal).join(',') + ')').join(',\n')};\n`);
      });
      write('\n');
    }
  }
  if (o.views && o.content !== 'data') {
    for (const v of all.filter((x) => x.type === 'VIEW')) {
      const create = (await objs(pool, `SHOW CREATE VIEW ${qi(db)}.${qi(v.name)}`))[0]['Create View'];
      write(`${o.drop ? `DROP VIEW IF EXISTS ${qi(v.name)};\n` : ''}${create};\n\n`);
    }
  }
  write('SET FOREIGN_KEY_CHECKS=1;\n');
}
async function dumpCsv(pool, db, table, write) {
  const esc = (v) => { const s = v === null ? '' : Buffer.isBuffer(v) ? '[BLOB]' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const cols = await columnsOf(pool, db, table);
  write('\ufeff' + cols.map((c) => esc(c.name)).join(',') + '\r\n'); // BOM ให้ Excel อ่านภาษาไทยถูก
  await eachPage(pool, db, table, 1000, (data) => data.forEach((r) => write(r.map(esc).join(',') + '\r\n')));
}
async function dumpJson(pool, db, o, write) {
  const { tables } = await baseTables(pool, db, o.tables);
  const jv = (v) => (Buffer.isBuffer(v) ? v.toString('base64') : v);
  write('{');
  let firstT = true;
  for (const t of tables) {
    write(`${firstT ? '' : ','}\n${JSON.stringify(t.name)}: [`); firstT = false;
    let first = true;
    await eachPage(pool, db, t.name, 1000, (data, cols) => {
      write(data.map((r) => (first ? (first = false, '\n') : ',\n') + JSON.stringify(Object.fromEntries(cols.map((c, i) => [c.name, jv(r[i])])))).join(''));
    });
    write('\n]');
  }
  write('\n}\n');
}
async function dumpXml(pool, db, o, write) {
  const { tables } = await baseTables(pool, db, o.tables);
  write(`<?xml version="1.0" encoding="utf-8"?>\n<database name="${xe(db)}">\n`);
  for (const t of tables) {
    write(` <table name="${xe(t.name)}">\n`);
    await eachPage(pool, db, t.name, 1000, (data, cols) => {
      write(data.map((r) => '  <row>' + cols.map((c, i) => {
        const v = r[i];
        return v === null ? `<col name="${xe(c.name)}" null="true"/>` : `<col name="${xe(c.name)}">${xe(Buffer.isBuffer(v) ? v.toString('base64') : typeof v === 'object' ? JSON.stringify(v) : v)}</col>`;
      }).join('') + '</row>\n').join(''));
    });
    write(' </table>\n');
  }
  write('</database>\n');
}

async function handleAdmin({ req, res, url, maria, adminDir, ui, log }) {
  // หัวความปลอดภัย: กันฝังหน้านี้ใน iframe (clickjacking), กันเดาชนิดไฟล์, ไม่ส่ง Referer ออกไป
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // กัน DNS rebinding: ยอมรับเฉพาะเมื่อเข้าด้วยชื่อ localhost / 127.0.0.1
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || '')) return sendJson(res, 403, { error: 'Forbidden host' });
  // คำขอที่เปลี่ยนข้อมูล ต้องมาจากหน้าเดียวกันเท่านั้น (ถ้าเบราว์เซอร์ส่ง Origin มา ต้องตรงกับ Host)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    let ok = req.headers.origin === 'http://' + req.headers.host;
    if (!ok) return sendJson(res, 403, { error: 'Forbidden origin' });
  }
  const sub = url.pathname.slice('/jsadmin'.length);
  if (sub === '') { res.statusCode = 301; res.setHeader('Location', '/jsadmin/'); return res.end(); }
  if (!sub.startsWith('/api/')) {
    let requested;
    try { requested = sub === '/' ? 'index.html' : decodeURIComponent(sub.slice(1)); }
    catch { return sendJson(res, 400, { error: 'Invalid path' }); }
    const root = path.resolve(adminDir);
    const file = path.resolve(root, requested);
    const relative = path.relative(root, file);
    const type = STATIC_TYPE[path.extname(file).toLowerCase()];
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      !type || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return sendJson(res, 404, { error: 'Not found' });
    }
    try { const actual = fs.realpathSync(file), base = fs.realpathSync(root); const rel = path.relative(base, actual); if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return sendJson(res, 404, { error: 'Not found' }); } catch { return sendJson(res, 404, { error: 'Not found' }); }
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');
    if (type.startsWith('text/html')) res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    return res.end(fs.readFileSync(file));
  }

  try {
    const sp = url.searchParams;
    const route = `${req.method} ${sub.slice(5)}`;
    let body = {};
    if (req.method === 'POST') {
      // header พิเศษนี้ทำให้เว็บอื่นยิงข้าม origin มาไม่ได้ (ติด CORS preflight)
      if (req.headers['x-jsadmin'] !== '1') return sendJson(res, 403, { error: 'Forbidden' });
      body = await readJson(req);
    }

    const authFile = authFilePath(maria, adminDir);
    const authRec = readAuthRecord(authFile);
    const session = getSession(req);
    const accountName = authRec?.username || 'root';
    const unchanged = () => {
      const latest = readAuthRecord(authFile);
      return latest?.hash === authRec?.hash && latest?.username === authRec?.username;
    };

    if (route === 'GET auth/status') {
      return sendJson(res, 200, {
        authenticated: Boolean(session),
        username: session?.username || (accountName === 'root' ? 'root' : ''),
        isDefault: !authRec,
      });
    }
    // ธีม/ภาษาที่ตั้งไว้ในแผงควบคุม (ไม่ใช่ข้อมูลลับ จึงอ่านได้ก่อนล็อกอิน — ใช้กับหน้า login ด้วย)
    if (route === 'GET ui-prefs') return sendJson(res, 200, (typeof ui === 'function' && ui()) || {});
    if (route === 'POST auth/login') {
      const username = String(body.username ?? 'root').trim();
      const password = String(body.password ?? '');
      const wait = loginLockedFor();
      if (wait) {
        res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
        return sendJson(res, 429, { error: `ลองเข้าสู่ระบบผิดหลายครั้งเกินไป กรุณารอ ${Math.ceil(wait / 1000)} วินาทีแล้วลองใหม่` });
      }
      if (username !== accountName || !(await verifyPassword(password, authRec)) || !unchanged()) {
        loginFailed();
        log?.('warn', `DB Studio: เข้าสู่ระบบไม่สำเร็จ (ครั้งที่ ${loginGuard.fails})${loginLockedFor() ? ' — ล็อกชั่วคราว' : ''}`);
        return sendJson(res, 401, { error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      }
      loginOk();
      pruneSessions();
      const sid = crypto.randomBytes(32).toString('hex');
      sessions.set(sid, { username, exp: Date.now() + SESSION_TTL });
      res.setHeader('Set-Cookie', `jsadmin_sid=${sid}; HttpOnly; SameSite=Strict; Path=/jsadmin; Max-Age=${SESSION_TTL / 1000}`);
      return sendJson(res, 200, { ok: true, username, isDefault: !authRec });
    }
    if (route === 'POST auth/logout') {
      if (session) sessions.delete(session.sid);
      res.setHeader('Set-Cookie', 'jsadmin_sid=; HttpOnly; SameSite=Strict; Path=/jsadmin; Max-Age=0');
      return sendJson(res, 200, { ok: true });
    }
    if (!session) {
      return sendJson(res, 401, { error: 'กรุณาเข้าสู่ระบบ' });
    }
    // ยังใช้รหัสเริ่มต้น "root" อยู่: ต้องตั้งรหัสใหม่ก่อน ถึงจะใช้งานส่วนอื่นได้
    if (!authRec && route !== 'POST auth/password') {
      return sendJson(res, 403, { error: 'กรุณาตั้งรหัสผ่านใหม่ก่อนใช้งาน (ตอนนี้ยังเป็นรหัสเริ่มต้น)', mustChangePassword: true });
    }
    if (route === 'POST auth/password') {
      const currentPassword = String(body.currentPassword ?? '');
      const newPassword = String(body.newPassword ?? '');
      if (!(await verifyPassword(currentPassword, authRec))) {
        throw new Error('รหัสผ่านเดิมไม่ถูกต้อง');
      }
      const username = body.username === undefined ? accountName : body.username;
      if (typeof username !== 'string' || !/^[\p{L}\p{M}\p{N}_.@-]{1,64}$/u.test(username))
        throw new Error('ชื่อผู้ใช้ต้องมี 1–64 ตัว ใช้ตัวอักษร ตัวเลข หรือ . _ @ -');
      if (!newPassword && (!authRec || username === accountName))
        throw new Error('กรุณากรอกรหัสผ่านใหม่');
      if (newPassword) {
        const weak = checkNewPassword(newPassword, currentPassword);
        if (weak) throw new Error(weak);
      }
      const credentials = newPassword ? await hashPassword(newPassword) : authRec;
      if (!sessions.has(session.sid) || !unchanged()) throw new Error('บัญชีมีการเปลี่ยนแปลง กรุณาเข้าสู่ระบบอีกครั้ง');
      const next = { username, salt: credentials.salt, hash: credentials.hash, updatedAt: new Date().toISOString() };
      fs.mkdirSync(path.dirname(authFile), { recursive: true });
      atomicJson(authFile, next);
      sessions.get(session.sid).username = username;
      for (const k of [...sessions.keys()]) if (k !== session.sid) sessions.delete(k);   // เปลี่ยนรหัสแล้ว เด้งทุกเครื่อง/แท็บอื่นออก
      loginOk();
      log?.('info', 'DB Studio: อัปเดตบัญชีแล้ว');
      return sendJson(res, 200, { ok: true, username });
    }

    // ประวัติการแก้ไขสำหรับแท็บ Tracking
    const historyFile = path.join(path.dirname(authFile), 'admin-history.jsonl');
    if (/^POST (sql$|row\/|table\/)/.test(route) && !(route === 'POST sql' && /^\s*(select|show|explain|desc|describe|use)\b[^;]*;?\s*$/i.test(body.sql || ''))) {
      res.on('finish', () => {
        if (res.statusCode !== 200) return;
        let detail = String(body.sql || JSON.stringify({ key: body.key, keys: body.keys, values: body.values, rows: body.rows?.length }));
        if (/identified\s+by|password/i.test(detail)) detail = '(ซ่อนข้อมูลรหัสผ่าน)';
        const entry = { time: Date.now(), action: route.slice(5), db: body.db || '', table: body.table || '', detail: detail.slice(0, 2000) };
        try { fs.appendFileSync(historyFile, JSON.stringify(entry) + '\n'); } catch { }
      });
    }
    if (route === 'GET history') {
      const db = sp.get('db'), table = String(sp.get('table'));
      const word = new RegExp(`(^|[^\\w$])${table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w$])`, 'i');
      let lines = [];
      try { lines = fs.readFileSync(historyFile, 'utf8').split('\n'); } catch { }
      const found = lines.flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
        .filter((e) => e.db === db && (e.table ? e.table === table : word.test(e.detail)));
      return sendJson(res, 200, found.slice(-500).reverse());
    }

    const pool = maria.adminPool();
    const tbl = (db, t) => `${qi(needDb(db))}.${qi(t)}`;
    const inTx = async (fn) => {
      const conn = await pool.getConnection();
      try { await conn.beginTransaction(); const r = await fn(conn); await conn.commit(); return r; }
      catch (e) { await conn.rollback().catch(() => { }); throw e; }
      finally { conn.release(); }
    };

    switch (route) {
      case 'GET ping': return sendJson(res, 200, { ok: true });

      /* ----- เซิร์ฟเวอร์ ----- */
      case 'GET server': {
        const status = Object.fromEntries(await arrs(pool, 'SHOW GLOBAL STATUS'));
        const vars = await arrs(pool, 'SHOW GLOBAL VARIABLES');
        const version = (await arrs(pool, 'SELECT VERSION()'))[0][0];
        const pick = ['Uptime', 'Threads_connected', 'Questions', 'Connections', 'Bytes_received', 'Bytes_sent', 'Aborted_connects', 'Slow_queries'];
        const engines = (await arrs(pool, 'SHOW ENGINES')).map((r) => [r[0], r[1], r[2]]);
        const charsets = (await arrs(pool, 'SHOW CHARACTER SET')).map((r) => [r[0], r[1], r[2], r[3]]);
        const binlogs = await arrs(pool, 'SHOW BINARY LOGS').then((r) => r.map((x) => [x[0], String(x[1])])).catch(() => []);
        return sendJson(res, 200, { version, port: maria.port, status: Object.fromEntries(pick.map((k) => [k, status[k]])), variables: vars, engines, charsets, binlogs });
      }
      case 'GET processlist': {
        const rows = await arrs(pool, 'SHOW FULL PROCESSLIST');
        return sendJson(res, 200, rows.map((r) => r.slice(0, 8).map(ser)));
      }
      case 'POST process/kill': {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) throw new Error('หมายเลขโปรเซสไม่ถูกต้อง');
        await pool.query(`KILL ${id}`); return sendJson(res, 200, { ok: true });
      }

      /* ----- ฐานข้อมูล ----- */
      case 'GET databases': {
        const list = await objs(pool,
          'SELECT s.SCHEMA_NAME name, s.DEFAULT_COLLATION_NAME collation, COUNT(t.TABLE_NAME) tables, COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) size ' +
          'FROM information_schema.SCHEMATA s LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME ' +
          'GROUP BY s.SCHEMA_NAME, s.DEFAULT_COLLATION_NAME ORDER BY s.SCHEMA_NAME');
        return sendJson(res, 200, list.map((d) => ({ ...d, tables: Number(d.tables), size: Number(d.size), system: SYSTEM_DBS.has(d.name) })));
      }
      case 'GET collations': {
        const r = await arrs(pool, "SELECT COLLATION_NAME FROM information_schema.COLLATIONS WHERE CHARACTER_SET_NAME IN ('utf8mb4','utf8mb3','latin1','tis620') ORDER BY COLLATION_NAME");
        return sendJson(res, 200, r.map((x) => x[0]));
      }
      case 'POST db/create': {
        const name = needDb(body.name);
        const coll = body.collation || 'utf8mb4_unicode_ci';
        if (!/^[a-z0-9_]+$/i.test(coll)) throw new Error('ชื่อ collation ไม่ถูกต้อง');
        await pool.query(`CREATE DATABASE ${qi(name)} CHARACTER SET ${coll.split('_')[0]} COLLATE ${coll}`);
        return sendJson(res, 200, { ok: true });
      }
      case 'POST db/drop': {
        const name = needDb(body.name);
        if (SYSTEM_DBS.has(name.toLowerCase())) throw new Error('ลบฐานข้อมูลระบบไม่ได้');
        await pool.query(`DROP DATABASE ${qi(name)}`);
        return sendJson(res, 200, { ok: true });
      }
      case 'GET schema': {   // ใช้กับ autocomplete และแผนผัง ER
        const db = needDb(sp.get('db'));
        const tl = await objs(pool, 'SELECT TABLE_NAME name, TABLE_TYPE type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [db]);
        const cl = await objs(pool, 'SELECT TABLE_NAME t, COLUMN_NAME name, COLUMN_TYPE type, COLUMN_KEY `key` FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION', [db]);
        const fks = await objs(pool, 'SELECT TABLE_NAME t, CONSTRAINT_NAME name, COLUMN_NAME col, REFERENCED_TABLE_NAME refTable, REFERENCED_COLUMN_NAME refCol FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL', [db, db]);
        const tables = Object.fromEntries(tl.map((t) => [t.name, { type: t.type === 'VIEW' ? 'view' : 'table', columns: [] }]));
        for (const c of cl) tables[c.t]?.columns.push({ name: c.name, type: c.type, key: c.key });
        return sendJson(res, 200, { tables, fks });
      }
      case 'GET search': {   // ค้นหาข้ามทั้งฐานข้อมูล
        const db = needDb(sp.get('db')); const q = sp.get('q') || '';
        if (!q) throw new Error('ใส่คำที่ต้องการค้นหา');
        const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
        const { tables } = await baseTables(pool, db, null);
        const found = [];
        for (const t of tables.slice(0, 200)) {
          const cols = (await columnsOf(pool, db, t.name)).filter((c) => !/blob|binary/i.test(c.dataType));
          if (!cols.length) continue;
          const n = Number((await arrs(pool, `SELECT COUNT(*) FROM ${tbl(db, t.name)} WHERE ${cols.map((c) => `CAST(${qi(c.name)} AS CHAR) LIKE ?`).join(' OR ')}`, cols.map(() => pattern)))[0][0]);
          if (n > 0) found.push({ table: t.name, count: n });
        }
        return sendJson(res, 200, { found, searched: Math.min(tables.length, 200) });
      }
      case 'GET objects': {   // view / procedure / function / trigger / event
        const db = needDb(sp.get('db'));
        const views = await objs(pool, 'SELECT TABLE_NAME name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [db]);
        const routines = await objs(pool, 'SELECT ROUTINE_NAME name, ROUTINE_TYPE type, DEFINER definer, CREATED created FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME', [db]);
        const triggers = await objs(pool, 'SELECT TRIGGER_NAME name, EVENT_OBJECT_TABLE tbl, EVENT_MANIPULATION event, ACTION_TIMING timing FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME', [db]);
        const events = await objs(pool, 'SELECT EVENT_NAME name, STATUS status, EVENT_TYPE type FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME', [db]);
        const sched = (await arrs(pool, "SHOW VARIABLES LIKE 'event_scheduler'"))[0]?.[1] || '';
        return sendJson(res, 200, { views, routines, triggers, events, scheduler: sched });
      }
      case 'GET object/code': {
        const db = needDb(sp.get('db')); const type = String(sp.get('type')).toUpperCase();
        if (!OBJ_TYPES.has(type)) throw new Error('ชนิดไม่ถูกต้อง');
        const row = (await objs(pool, `SHOW CREATE ${type} ${tbl(db, sp.get('name'))}`))[0];
        const key = Object.keys(row).find((k) => /^(Create|SQL Original)/i.test(k));
        return sendJson(res, 200, { sql: row[key] });
      }
      case 'POST object/drop': {
        const type = String(body.type).toUpperCase();
        if (!OBJ_TYPES.has(type)) throw new Error('ชนิดไม่ถูกต้อง');
        await pool.query(`DROP ${type} ${tbl(body.db, body.name)}`); return sendJson(res, 200, { ok: true });
      }

      /* ----- ตาราง ----- */
      case 'GET tables': {
        const db = needDb(sp.get('db'));
        const list = await objs(pool,
          'SELECT TABLE_NAME name, TABLE_TYPE type, ENGINE engine, TABLE_ROWS `rows`, DATA_LENGTH + INDEX_LENGTH size, TABLE_COLLATION collation, AUTO_INCREMENT autoInc, TABLE_COMMENT comment ' +
          'FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [db]);
        return sendJson(res, 200, list.map((t) => ({ ...t, type: t.type === 'VIEW' ? 'view' : 'table', rows: t.rows == null ? null : Number(t.rows), size: Number(t.size || 0) })));
      }
      case 'GET structure': {
        const db = needDb(sp.get('db')); const t = await requireTable(pool, db, sp.get('table'));
        const isView = t.type === 'VIEW';
        const idxRows = isView ? [] : await objs(pool, `SHOW INDEX FROM ${tbl(db, t.name)}`);
        const indexes = {};
        for (const r of idxRows) { (indexes[r.Key_name] ||= { name: r.Key_name, unique: Number(r.Non_unique) === 0, type: r.Index_type, columns: [] }).columns.push(r.Column_name); }
        const create = (await objs(pool, `SHOW CREATE ${isView ? 'VIEW' : 'TABLE'} ${tbl(db, t.name)}`))[0];
        const fks = isView ? [] : await objs(pool,
          'SELECT k.CONSTRAINT_NAME name, k.COLUMN_NAME col, k.REFERENCED_TABLE_NAME refTable, k.REFERENCED_COLUMN_NAME refCol, r.UPDATE_RULE onUpdate, r.DELETE_RULE onDelete ' +
          'FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME ' +
          'WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION', [db, t.name]);
        const meta = (await objs(pool, 'SELECT TABLE_COLLATION collation, AUTO_INCREMENT autoInc, TABLE_COMMENT comment FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [db, t.name]))[0] || {};
        return sendJson(res, 200, { type: isView ? 'view' : 'table', engine: t.engine, meta, columns: await columnsOf(pool, db, t.name), indexes: Object.values(indexes), foreignKeys: fks, sql: create['Create Table'] || create['Create View'] });
      }
      case 'GET browse': {
        const db = needDb(sp.get('db')); const t = await requireTable(pool, db, sp.get('table'));
        const cols = await columnsOf(pool, db, t.name);
        const names = cols.map((c) => c.name);
        const keyCols = keyColsOf(cols, t.type === 'VIEW');
        const q = sp.get('q') || '';
        const limit = Math.min(500, Math.max(1, +sp.get('limit') || 25));
        const page = Math.max(1, +sp.get('page') || 1);
        const sort = names.includes(sp.get('sort')) ? sp.get('sort') : null;
        const dir = sp.get('dir') === 'desc' ? 'DESC' : 'ASC';
        const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
        const where = q ? ' WHERE ' + names.map((n) => `CAST(${qi(n)} AS CHAR) LIKE ?`).join(' OR ') : '';
        const params = q ? names.map(() => pattern) : [];
        const total = Number((await arrs(pool, `SELECT COUNT(*) FROM ${tbl(db, t.name)}${where}`, params))[0][0]);
        const order = sort ? ` ORDER BY ${qi(sort)} ${dir}` : '';
        const data = await arrs(pool, `SELECT * FROM ${tbl(db, t.name)}${where}${order} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
        return sendJson(res, 200, { columns: names, rows: data.map((r) => r.map(ser)), keyCols, editable: keyCols.length > 0, total });
      }
      case 'GET blob': {   // ดาวน์โหลดข้อมูลในคอลัมน์ BLOB
        const db = needDb(sp.get('db')); const t = await requireTable(pool, db, sp.get('table'));
        const cols = await columnsOf(pool, db, t.name);
        const col = cols.find((c) => c.name === sp.get('column'));
        if (!col) throw new Error('ไม่พบคอลัมน์');
        const w = whereKey(JSON.parse(sp.get('key') || '{}'), keyColsOf(cols, t.type === 'VIEW'));
        const r = await arrs(pool, `SELECT ${qi(col.name)} FROM ${tbl(db, t.name)} WHERE ${w.sql} LIMIT 1`, w.vals);
        if (!r.length || r[0][0] === null) throw new Error('ไม่มีข้อมูล');
        const buf = Buffer.isBuffer(r[0][0]) ? r[0][0] : Buffer.from(String(r[0][0]));
        const sniff = buf.slice(0, 4).toString('hex');
        const type = sniff.startsWith('89504e47') ? 'image/png' : sniff.startsWith('ffd8ff') ? 'image/jpeg' : sniff.startsWith('47494638') ? 'image/gif' : sniff.startsWith('25504446') ? 'application/pdf' : 'application/octet-stream';
        res.statusCode = 200;
        try { const actual = fs.realpathSync(file), base = fs.realpathSync(root); const rel = path.relative(base, actual); if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return sendJson(res, 404, { error: 'Not found' }); } catch { return sendJson(res, 404, { error: 'Not found' }); }
        res.setHeader('Content-Type', type);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(col.name)}`);
        return res.end(buf);
      }
      case 'POST sql': {
        const t0 = Date.now();
        if (body.db) needDb(body.db);
        const max = Math.min(50000, Math.max(1, Number(body.maxRows) || 1000));
        const conn = await maria.connect(body.db || undefined, { multipleStatements: true, rowsAsArray: true });
        try {
          const [rows, fields] = await conn.query(String(body.sql || ''));
          return sendJson(res, 200, { results: normalize(rows, fields, max), ms: Date.now() - t0 });
        } finally { await conn.end().catch(() => { }); }
      }
      case 'POST row/insert': {
        const t = await requireTable(pool, body.db, body.table);
        const cols = (await columnsOf(pool, body.db, t.name)).map((c) => c.name);
        const keys = Object.keys(body.values || {}).filter((k) => cols.includes(k));
        const sql = keys.length ? `INSERT INTO ${tbl(body.db, t.name)} (${keys.map(qi).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})` : `INSERT INTO ${tbl(body.db, t.name)} () VALUES ()`;
        const [r] = await pool.query(sql, keys.map((k) => dec(body.values[k])));
        return sendJson(res, 200, { insertId: String(r.insertId || 0) });
      }
      case 'POST row/insert-many': {   // นำเข้า CSV: ทำในธุรกรรมเดียว ผิดแถวเดียวจะยกเลิกทั้งชุด
        const t = await requireTable(pool, body.db, body.table);
        const cols = (await columnsOf(pool, body.db, t.name)).map((c) => c.name);
        const use = (body.columns || []).filter((c) => cols.includes(c));
        if (!use.length || use.length !== (body.columns || []).length) throw new Error('คอลัมน์ที่จะนำเข้าไม่ถูกต้อง');
        const rows = (body.rows || []).slice(0, 5000).map((r) => r.map(dec));
        if (!rows.length) throw new Error('ไม่มีแถวให้นำเข้า');
        await inTx((c) => c.query(`INSERT INTO ${tbl(body.db, t.name)} (${use.map(qi).join(', ')}) VALUES ?`, [rows]));
        return sendJson(res, 200, { inserted: rows.length });
      }
      case 'POST row/update': {
        const t = await requireTable(pool, body.db, body.table);
        const cols = await columnsOf(pool, body.db, t.name);
        const w = whereKey(body.key, keyColsOf(cols, t.type === 'VIEW'));
        const keys = Object.keys(body.values || {}).filter((k) => cols.some((c) => c.name === k));
        if (!keys.length) throw new Error('ไม่มีคอลัมน์ให้แก้ไข');
        const [r] = await pool.query(`UPDATE ${tbl(body.db, t.name)} SET ${keys.map((k) => qi(k) + ' = ?').join(', ')} WHERE ${w.sql} LIMIT 1`, [...keys.map((k) => dec(body.values[k])), ...w.vals]);
        return sendJson(res, 200, { changes: r.affectedRows });
      }
      case 'POST row/delete': {
        const t = await requireTable(pool, body.db, body.table);
        const w = whereKey(body.key, keyColsOf(await columnsOf(pool, body.db, t.name), t.type === 'VIEW'));
        const [r] = await pool.query(`DELETE FROM ${tbl(body.db, t.name)} WHERE ${w.sql} LIMIT 1`, w.vals);
        return sendJson(res, 200, { changes: r.affectedRows });
      }
      case 'POST row/delete-many': {
        const t = await requireTable(pool, body.db, body.table);
        const keyCols = keyColsOf(await columnsOf(pool, body.db, t.name), t.type === 'VIEW');
        const keys = (body.keys || []).slice(0, 500);
        if (!keys.length) throw new Error('ไม่ได้เลือกแถว');
        const n = await inTx(async (c) => {
          let total = 0;
          for (const k of keys) { const w = whereKey(k, keyCols); total += (await c.query(`DELETE FROM ${tbl(body.db, t.name)} WHERE ${w.sql} LIMIT 1`, w.vals))[0].affectedRows; }
          return total;
        });
        return sendJson(res, 200, { changes: n });
      }
      case 'POST table/empty': {
        const t = await requireTable(pool, body.db, body.table);
        await pool.query(`TRUNCATE TABLE ${tbl(body.db, t.name)}`); return sendJson(res, 200, { ok: true });
      }
      case 'POST table/drop': {
        const t = await requireTable(pool, body.db, body.table);
        await pool.query(`DROP ${t.type === 'VIEW' ? 'VIEW' : 'TABLE'} ${tbl(body.db, t.name)}`); return sendJson(res, 200, { ok: true });
      }

      /* ----- ผู้ใช้และสิทธิ์ ----- */
      case 'GET users': {
        const list = await objs(pool, 'SELECT User AS `user`, Host AS `host`, is_role AS `role` FROM mysql.user ORDER BY User, Host');
        return sendJson(res, 200, list.map(u=>({...u, protected:protectedAccount(u)})));
      }
      case 'GET user/public':
        return sendJson(res,200,(await arrs(pool,'SHOW GRANTS FOR PUBLIC')).map(r=>r[0]));
      case 'GET user/grants': {
        const rows = await arrs(pool, 'SHOW GRANTS FOR ?@?', [sp.get('user'),sp.get('host')]);
        return sendJson(res, 200, rows.map(r=>r[0].replace(/\s+IDENTIFIED\s+[\s\S]*/i,'')));
      }
      case 'POST user/create': {
        const { user, host = 'localhost', password, db, privileges = 'NONE', createDb } = body;
        await mutableAccount(pool,user,host,true);
        if (typeof password !== 'string' || !password || !['NONE','READ','ALL'].includes(privileges)) throw Error('ตรวจสอบรหัสผ่านและสิทธิ์');
        const target = createDb ? appDatabase(user) : db ? appDatabase(db) : null;
        if (!target && privileges !== 'NONE') throw Error('เลือกฐานข้อมูลก่อน');
        await pool.query('CREATE USER ?@? IDENTIFIED BY ?', [user, host, password]);
        if (createDb) await pool.query('CREATE DATABASE IF NOT EXISTS '+qi(target)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
        if (privileges !== 'NONE') await pool.query('GRANT '+(privileges==='READ'?'SELECT':'ALL PRIVILEGES')+' ON '+databaseTarget(target)+' TO ?@?', [user,host]);
        return sendJson(res,200,{ok:true});
      }
      case 'POST user/scope':
      case 'POST user/grant':
      case 'POST user/drop':
      case 'POST user/password':
      case 'POST user/rename':
      case 'POST user/lock':
      case 'POST user/limits': {
        const {user,host} = body;
        await mutableAccount(pool,user,host);
        const account = [user,host];
        if (route === 'POST user/scope') return sendJson(res,200,await applyReadScope(pool,body));
        if (route === 'POST user/grant') {
          const db = appDatabase(body.db);
          const privs = [...new Set(body.privileges)];
          if (!privs.length || privs.some(p=>!PRIVS.has(p))) throw Error('รายการสิทธิ์ไม่ถูกต้อง');
          let target = databaseTarget(db);
          let clause = privs.includes('ALL PRIVILEGES') ? 'ALL PRIVILEGES' : privs.join(', ');
          if (body.table !== undefined) {
            const table = await requireTable(pool,db,body.table);
            target = qi(db)+'.'+qi(table.name);
            if (body.columns?.length) {
              const names = new Set((await columnsOf(pool,db,table.name)).map(c=>c.name));
              if (!Array.isArray(body.columns) || body.columns.some(c=>!names.has(c)) || privs.some(p=>!['SELECT','INSERT','UPDATE','REFERENCES'].includes(p))) throw Error('ตรวจสอบสิทธิ์รายคอลัมน์');
              clause = privs.map(p=>p+' ('+body.columns.map(qi).join(', ')+')').join(', ');
            }
          }
          await pool.query((body.revoke?'REVOKE ':'GRANT ')+clause+' ON '+target+(body.revoke?' FROM ':' TO ')+'?@?',account);
        } else if (route === 'POST user/password') {
          if (typeof body.password !== 'string' || !body.password.trim()) throw Error('ต้องใส่รหัสผ่านใหม่');
          await pool.query('ALTER USER ?@? IDENTIFIED BY ?', [...account,body.password]);
        } else if (route === 'POST user/rename') {
          await mutableAccount(pool,body.newName,body.newHost,true);
          await pool.query('RENAME USER ?@? TO ?@?', [...account,body.newName,body.newHost]);
        } else if (route === 'POST user/lock') {
          await pool.query('ALTER USER ?@? ACCOUNT '+(body.lock?'LOCK':'UNLOCK'),account);
        } else if (route === 'POST user/limits') {
          const values = ['qph','uph','cph','muc'].map(k=>body[k]);
          if (values.some(n=>!Number.isSafeInteger(n)||n<0)) throw Error('ตรวจสอบค่าจำกัด');
          await pool.query('ALTER USER ?@? WITH MAX_QUERIES_PER_HOUR ? MAX_UPDATES_PER_HOUR ? MAX_CONNECTIONS_PER_HOUR ? MAX_USER_CONNECTIONS ?', [...account,...values]);
        } else await pool.query('DROP USER ?@?',account);
        return sendJson(res,200,{ok:true});
      }
      /* ----- ส่งออก ----- */
      case 'GET export': {
        if (sp.get('db') === '*') {   // ส่งออกทุกฐานข้อมูล
          const gz = sp.get('gzip') === '1';
          const names = (await objs(pool, 'SELECT SCHEMA_NAME name FROM information_schema.SCHEMATA')).map((r) => r.name).filter((n) => !SYSTEM_DBS.has(n));
          res.setHeader('Content-Type', gz ? 'application/gzip' : 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="all-databases.sql${gz ? '.gz' : ''}"`);
          const out = gz ? zlib.createGzip() : res;
          if (gz) out.pipe(res);
          try { for (const n of names) await dumpSql(pool, n, { content: 'both', drop: true, useDb: true, views: true }, (s) => out.write(s)); }
          catch (e) { out.write(`\n-- ผิดพลาด: ${e.message}\n`); }
          return out.end();
        }
        const db = needDb(sp.get('db')); const fmt = sp.get('format') || 'sql';
        const single = sp.get('table');
        const only = single ? [single] : sp.get('tables') ? sp.get('tables').split(',').filter(Boolean) : null;
        const content = ['both', 'structure', 'data'].includes(sp.get('content')) ? sp.get('content') : 'both';
        const gz = sp.get('gzip') === '1';
        if (!['sql', 'csv', 'json', 'xml'].includes(fmt)) throw new Error('รูปแบบไม่ถูกต้อง');
        if (single) await requireTable(pool, db, single);
        if (fmt === 'csv' && !(only && only.length === 1)) throw new Error('CSV ส่งออกได้ทีละตาราง');
        const base = single ? `${db}_${single}` : only && only.length === 1 ? `${db}_${only[0]}` : db;
        res.statusCode = 200;
        res.setHeader('Content-Type', gz ? 'application/gzip' : fmt === 'csv' ? 'text/csv; charset=utf-8' : fmt === 'json' ? 'application/json; charset=utf-8' : fmt === 'xml' ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(base + '.' + fmt + (gz ? '.gz' : ''))}`);
        let write, finish;
        if (gz) { const z = zlib.createGzip(); z.pipe(res); write = (s) => z.write(s); finish = () => z.end(); }
        else { write = (s) => res.write(s); finish = () => res.end(); }
        try {
          const o = { tables: only, content, drop: sp.get('drop') !== '0', useDb: !single, views: !only };
          if (fmt === 'csv') await dumpCsv(pool, db, only[0], write);
          else if (fmt === 'json') await dumpJson(pool, db, o, write);
          else if (fmt === 'xml') await dumpXml(pool, db, o, write);
          else await dumpSql(pool, db, o, write);
        } catch (e) { write(`\n-- ผิดพลาด: ${e.message}\n`); }
        return finish();
      }
      default: return sendJson(res, 404, { error: 'ไม่พบ API นี้' });
    }
  } catch (err) {
    return sendJson(res, 400, { error: err.message || String(err) });
  }
}
module.exports = { handleAdmin, isDefaultPassword, clearSessions: () => sessions.clear() };