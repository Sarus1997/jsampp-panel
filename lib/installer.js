// ตัวจัดการเวอร์ชัน MariaDB (แบบพกพา): ติดตั้งหลายเวอร์ชันเคียงกันใน runtime/ แล้วสลับเวอร์ชันที่ใช้งานได้
// โดยไม่ต้องลบของเดิมหรือติดตั้งใหม่ — ข้อมูลฐานข้อมูลอยู่นอกโฟลเดอร์นี้ จึงไม่ถูกแตะต้อง
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { head, fetchText, download } = require('./download');
const { checksumFor, replaceDirectory } = require('./verified-archive');
const { readManifest, writeManifest } = require('./runtime');

const MARIADB_BASE = (process.env.JSADMIN_MARIADB_BASE || 'https://archive.mariadb.org').replace(/\/+$/, '');
// ซีรีส์ที่เป็น LTS (รองรับระยะยาว) — ซีรีส์อื่นเป็นรุ่น rolling/ทดลอง
const LTS_SERIES = new Set(['10.6', '10.11', '11.4', '11.8', '12.3']);
const DEFAULT_SERIES = '11.8';
const FALLBACK_VERSIONS = ['11.8.10', '11.8.9', '11.8.8', '11.8.5'];
const MIN_SERIES = '10.6';
const VERSION_RE = /^\d+\.\d+\.\d+$/;

const seriesOf = (v) => v.split('.').slice(0, 2).join('.');
function cmp(a, b) {
  const x = a.split('.').map(Number),
    y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

function mariadbPlan(v, platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64')
    return {
      rel: `winx64-packages/mariadb-${v}-winx64.zip`,
      kind: 'zip',
      exe: path.join('bin', 'mariadbd.exe'),
    };
  if (platform === 'linux' && arch === 'x64')
    return {
      rel: `bintar-linux-systemd-x86_64/mariadb-${v}-linux-systemd-x86_64.tar.gz`,
      kind: 'tgz',
      exe: path.join('bin', 'mariadbd'),
    };
  return null;
}
const supported = () => ({ mariadb: !!mariadbPlan('0.0.0') });
const urlFor = (v) => `${MARIADB_BASE}/mariadb-${v}/${mariadbPlan(v).rel}`;

async function downloadMaria(version, plan, file, progress, get = download, log = () => {}) {
  const url = `${MARIADB_BASE}/mariadb-${version}/${plan.rel}`;
  const mirror = `https://downloads.mariadb.org/rest-api/mariadb/${version}/${path.posix.basename(plan.rel)}`;
  try {
    return await get(process.env.JSADMIN_MARIADB_BASE ? url : mirror, file, progress);
  } catch (e) {
    // Retry a transfer error only. Neither extraction nor hash validation is retried.
    if (process.env.JSADMIN_MARIADB_BASE || ['ENOSPC', 'EACCES', 'EPERM', 'EROFS'].includes(e.code)) throw e;
    log('warn', `ดาวน์โหลดไม่สำเร็จ (${e.message}) กำลังลองผ่าน archive.mariadb.org`);
    return get(url, file, progress);
  }
}

async function mariadbChecksum(version, plan, read = fetchText) {
  const base = `${MARIADB_BASE}/mariadb-${version}`;
  const filename = path.posix.basename(plan.rel);
  const errors = [];
  // Modern archives put the manifest beside the package. Some older mirrors
  // provide a release-wide manifest. Never try another hash after a mismatch.
  for (const url of [`${base}/${path.posix.dirname(plan.rel)}/sha256sums.txt`, `${base}/sha256sums.txt`]) {
    let text;
    try {
      text = await read(url);
    } catch (e) {
      errors.push(`${url} (${e.message})`);
      continue;
    }
    const digest = checksumFor(text, [filename, plan.rel]);
    if (digest) return digest;
    errors.push(`${url} (no entry for ${filename})`);
  }
  const api = `https://downloads.mariadb.org/rest-api/mariadb/${version}/`;
  try {
    const files = JSON.parse(await read(api)).release_data?.[version]?.files;
    const entry = files?.find((f) => f.file_name === filename);
    const hash = entry?.checksum?.sha256sum;
    if (typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash)) return hash.toLowerCase();
    errors.push(`${api} (no SHA-256 for ${filename})`);
  } catch (e) {
    errors.push(`${api} (${e.message})`);
  }
  throw Error('MariaDB: cannot verify SHA-256: ' + errors.join(' | '));
}

function complete(dir, plan) {
  return (
    !!plan &&
    fs.existsSync(path.join(dir, plan.exe)) &&
    (plan.kind === 'zip'
      ? ['bin/mariadb-install-db.exe', 'bin/mysql_install_db.exe']
      : [
          'scripts/mariadb-install-db',
          'bin/mariadb-install-db',
          'scripts/mysql_install_db',
          'bin/mysql_install_db',
        ]
    ).some((name) => fs.existsSync(path.join(dir, name)))
  );
}

let remoteCache = null; // { at, data }

class Installer {
  constructor({ dir, log = () => {}, onProgress = () => {}, read = fetchText, get = download }) {
    Object.assign(this, { dir, log, onProgress, read, get });
  }

  /* ---------- สิ่งที่ติดตั้งไว้ในเครื่อง ---------- */
  listInstalled() {
    const m = readManifest(this.dir) || {};
    const out = new Map();
    const add = (e) => {
      if (
        VERSION_RE.test(e?.version) &&
        ['mariadb', 'mariadb-' + e.version].includes(e.dir) &&
        complete(path.join(this.dir, e.dir), mariadbPlan(e.version))
      )
        out.set(e.version, { version: e.version, dir: e.dir });
    };
    (m.mariadbInstalled || []).forEach(add);
    add(m.mariadb);
    return [...out.values()].sort((a, b) => cmp(b.version, a.version));
  }
  active() {
    const m = readManifest(this.dir) || {};
    return this.listInstalled().find((x) => x.version === m.mariadb?.version) || null;
  }
  status() {
    return { mariadb: !!this.active(), supported: supported() };
  }

  /* ---------- ตรวจเวอร์ชันบนเซิร์ฟเวอร์ ---------- */
  // คืนรายการซีรีส์ (ใหม่ → เก่า) พร้อมเวอร์ชันล่าสุดที่มีไฟล์สำหรับระบบนี้จริง
  async fetchRemote({ force = false } = {}) {
    if (!supported().mariadb)
      throw new Error(`ยังไม่รองรับ MariaDB อัตโนมัติบน ${process.platform}/${process.arch}`);
    if (!force && remoteCache && Date.now() - remoteCache.at < 10 * 60 * 1000) return remoteCache.data;
    const html = await this.read(`${MARIADB_BASE}/`);
    const all = new Set();
    for (const m of html.matchAll(/href="mariadb-(\d+\.\d+\.\d+)\/?"/g)) all.add(m[1]);
    const bySeries = new Map();
    for (const v of all) {
      const s = seriesOf(v);
      if (cmp(s, MIN_SERIES) < 0) continue;
      if (!bySeries.has(s)) bySeries.set(s, []);
      bySeries.get(s).push(v);
    }
    const ordered = [...bySeries.keys()].sort((a, b) => cmp(b, a));
    const seriesList = ordered.filter((s, i) => i < 8 || LTS_SERIES.has(s));
    const data = await Promise.all(
      seriesList.map(async (s) => {
        const versions = bySeries.get(s).sort((a, b) => cmp(b, a));
        let latest = null;
        for (const v of versions.slice(0, 5)) {
          if (await head(urlFor(v))) {
            latest = v;
            break;
          }
        } // ข้ามรุ่นที่ไม่มีไฟล์ของระบบนี้
        return {
          series: s,
          lts: LTS_SERIES.has(s),
          latest,
          versions: versions.filter((v) => latest && cmp(v, latest) <= 0),
        };
      }),
    );
    const result = data.filter((x) => x.latest);
    if (!result.length) throw new Error('ไม่พบรายการเวอร์ชัน MariaDB (ตรวจการเชื่อมต่ออินเทอร์เน็ต)');
    remoteCache = { at: Date.now(), data: result };
    return result;
  }

  /* ---------- ติดตั้งครั้งแรก (npm run setup / ปุ่มติดตั้ง) ---------- */
  async installAll() {
    const s = this.status();
    if (!s.supported.mariadb)
      throw new Error(
        `ยังไม่รองรับการติดตั้ง MariaDB อัตโนมัติบน ${process.platform}/${process.arch} — ติดตั้ง MariaDB เองแล้วใส่ "mariadbBasedir" ในไฟล์ settings.json`,
      );
    if (!s.mariadb) {
      const v = await this.pickDefaultVersion();
      await this.install(v, 0, 100);
      this.activate(v);
    }
    this.onProgress(100, 'ติดตั้งเสร็จแล้ว');
  }
  async pickDefaultVersion() {
    const pin = process.env.JSAMPP_MARIADB_VERSION || process.env.JSADMIN_MARIADB_VERSION;
    if (pin) return pin;
    try {
      const r = await this.fetchRemote();
      const s = r.find((x) => x.series === DEFAULT_SERIES);
      if (s) return s.latest;
      throw Error('Default series not available');
    } catch {
      for (const v of FALLBACK_VERSIONS) {
        try {
          await mariadbChecksum(v, mariadbPlan(v), this.read);
          return v;
        } catch (e) {
          this.log('warn', e.message);
        }
      }
      throw new Error(
        'ไม่พบไฟล์ MariaDB บน archive.mariadb.org (ตรวจการเชื่อมต่ออินเทอร์เน็ต หรือกำหนดรุ่นเองด้วยตัวแปร JSADMIN_MARIADB_VERSION)',
      );
    }
  }

  /* ---------- ดาวน์โหลด + ตรวจ checksum + แตกไฟล์ลงโฟลเดอร์ของเวอร์ชันนั้น (ยังไม่สลับใช้งาน) ---------- */
  async install(v, from = 0, to = 100, { force = false } = {}) {
    if (typeof v !== 'string' || !VERSION_RE.test(v) || cmp(seriesOf(v), MIN_SERIES) < 0)
      throw Error('รูปแบบหรือรุ่น MariaDB ไม่ถูกต้อง');
    const plan = mariadbPlan(v);
    if (!plan) throw Error('ระบบนี้ติดตั้ง MariaDB อัตโนมัติไม่ได้');
    const dirName = `mariadb-${v}`,
      dest = path.join(this.dir, dirName);
    const result = { version: v, dir: dirName };
    if (!force && complete(dest, plan)) {
      this.register(v, dirName);
      this.onProgress(to, `มี MariaDB ${v} อยู่แล้ว`);
      return result;
    }
    const span = to - from;
    this.log('info', `ตรวจรายการ SHA-256 ของ MariaDB ${v} …`);
    const expected = await mariadbChecksum(v, plan, this.read);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(this.dir, '.maria-'));
    try {
      const file = path.join(tmp, path.basename(plan.rel));
      this.log('info', `ดาวน์โหลด MariaDB ${v} …`);
      const sha = await downloadMaria(
        v,
        plan,
        file,
        (g, t) => this.onProgress(Math.round(from + span * 0.85 * (t ? g / t : 0)), `ดาวน์โหลด MariaDB ${v}`),
        this.get,
        this.log,
      );
      if (sha.toLowerCase() !== expected) throw Error(`MariaDB ${v}: SHA-256 ไม่ตรง ยกเลิกการติดตั้ง`);
      this.log('info', `MariaDB ${v} SHA-256 OK: ${expected}`);
      this.onProgress(Math.round(from + span * 0.9), `แตกไฟล์ MariaDB ${v}`);
      const source = await this.extract(file, path.join(tmp, 'unpacked'), plan.kind);
      if (!complete(source, plan))
        throw Error(`MariaDB ${v}: ไม่พบไฟล์เซิร์ฟเวอร์หรือเครื่องมือสร้างฐานข้อมูล`);
      for (const junk of ['mysql-test', 'sql-bench', 'include'])
        fs.rmSync(path.join(source, junk), { recursive: true, force: true });
      replaceDirectory(source, dest, () => this.register(v, dirName));
      this.onProgress(to, `ติดตั้ง MariaDB ${v} แล้ว`);
      return result;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  register(version, dir) {
    const m = readManifest(this.dir) || {};
    const list = (m.mariadbInstalled || []).filter((e) => e.version !== version);
    list.push({ version, dir });
    writeManifest(this.dir, { mariadbInstalled: list });
  }

  /* ---------- สลับเวอร์ชันที่ใช้งาน (เก็บตัวเก่าไว้เผื่อย้อนกลับ) ---------- */
  activate(version) {
    const e = this.listInstalled().find((x) => x.version === version);
    if (!e) throw new Error(`ยังไม่ได้ติดตั้ง MariaDB ${version}`);
    const m = readManifest(this.dir) || {};
    const prev = m.mariadb && m.mariadb.version !== version ? m.mariadb : m.mariadbPrevious || null;
    writeManifest(this.dir, { mariadb: { version: e.version, dir: e.dir }, mariadbPrevious: prev });
    this.log('info', `ใช้ MariaDB ${version} เป็นเวอร์ชันหลัก`);
  }

  // ลบเวอร์ชันที่ไม่ได้ใช้งานเพื่อคืนพื้นที่ดิสก์
  remove(version) {
    const act = this.active();
    if (act?.version === version) throw new Error('ลบเวอร์ชันที่กำลังใช้งานอยู่ไม่ได้');
    const e = this.listInstalled().find((x) => x.version === version);
    if (!e) return;
    fs.rmSync(path.join(this.dir, e.dir), { recursive: true, force: true });
    const m = readManifest(this.dir) || {};
    writeManifest(this.dir, {
      mariadbInstalled: (m.mariadbInstalled || []).filter((x) => x.version !== version),
      mariadbPrevious: m.mariadbPrevious?.version === version ? null : m.mariadbPrevious || null,
    });
    this.log('info', `ลบ MariaDB ${version} แล้ว`);
  }

  async extract(file, tmp, kind) {
    fs.mkdirSync(tmp, { recursive: true });
    // zip ใช้เฉพาะบน Windows: แตกด้วย tar.exe ที่มากับ Windows 10+ (ไม่พึ่ง extract-zip ที่พังบน Node รุ่นใหม่)
    if (kind === 'zip') {
      const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      await promisify(execFile)(tarExe, ['-xf', file, '-C', tmp], { windowsHide: true });
    } else await require('tar').x({ file, cwd: tmp });
    // ไฟล์บีบอัดมีโฟลเดอร์ชั้นนอก 1 ชั้น (mariadb-x.y.z-...) -> ยกเนื้อในขึ้นมา
    const entries = fs.readdirSync(tmp);
    const inner =
      entries.length === 1 && fs.statSync(path.join(tmp, entries[0])).isDirectory()
        ? path.join(tmp, entries[0])
        : tmp;
    return inner;
  }
}
module.exports = {
  Installer,
  supported,
  mariadbPlan,
  mariadbChecksum,
  downloadMaria,
  seriesOf,
  cmp,
  VERSION_RE,
  LTS_SERIES,
};
