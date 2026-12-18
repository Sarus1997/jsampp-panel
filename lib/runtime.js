// อ่าน/เขียน manifest ของส่วนประกอบที่ติดตั้งแล้ว (MariaDB)
const fs = require('fs');
const path = require('path');

function readManifest(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return null; }
}
function writeManifest(dir, patch) {
  fs.mkdirSync(dir, { recursive: true });
  const m = { ...(readManifest(dir) || {}), ...patch };
  require('./install-layout').atomicJson(path.join(dir, 'manifest.json'), m);
  return m;
}
// หาโฟลเดอร์ runtime แรกที่มี manifest (ของที่แพ็กมากับโปรแกรมมาก่อน แล้วค่อยของที่ดาวน์โหลดทีหลัง)
function findRuntime(dirs) {
  for (const d of dirs) if (d && readManifest(d)) return d;
  return null;
}
// หา MariaDB ที่ใช้งานอยู่ จากรายการโฟลเดอร์ runtime (ลำดับก่อน = สำคัญกว่า)
// อ่านชื่อโฟลเดอร์จาก manifest จึงรองรับหลายเวอร์ชันเคียงกัน (mariadb-11.8.10, mariadb-11.8.11, …) และของเก่าที่ชื่อ "mariadb"
function findMariadb(dirs) {
  for (const d of dirs) {
    const m = d && readManifest(d);
    if (!m?.mariadb?.dir) continue;
    const base = path.join(d, m.mariadb.dir);
    if (fs.existsSync(base)) return { version: m.mariadb.version || null, base, runtimeDir: d };
  }
  return null;
}
module.exports = { readManifest, writeManifest, findRuntime, findMariadb };
