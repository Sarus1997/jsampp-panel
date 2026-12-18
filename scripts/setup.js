// ดาวน์โหลด MariaDB ลงโฟลเดอร์ ./runtime  (รัน: npm run setup)
// ใช้เมื่อรันจากซอร์สเท่านั้น npm run dist จัดเตรียมไฟล์ใหม่ใน release-runtime แยกต่างหาก
const path = require('path');
const { Installer } = require('../lib/installer');

const dir = path.join(__dirname, '..', 'runtime');
let last = '';
const inst = new Installer({
  dir,
  log: (level, msg) => console.log(`[${level}] ${msg}`),
  onProgress: (pct, text) => { const line = `${String(pct).padStart(3)}%  ${text}`; if (line !== last) { last = line; console.log(line); } },
});
console.log(`ติดตั้งลง ${dir}`);
inst.installAll()
  .then(() => console.log('เสร็จแล้ว — รัน npm start เพื่อเปิดโปรแกรม'))
  .catch((e) => { console.error('ผิดพลาด:', e.message); process.exit(1); });
