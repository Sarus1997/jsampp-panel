// electron-builder ต้องมีโฟลเดอร์ runtime เสมอ (ถ้ายังไม่ได้ npm run setup ก็สร้างโฟลเดอร์ว่างให้)
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'runtime');
fs.mkdirSync(dir, { recursive: true });
if (!fs.existsSync(path.join(dir, 'manifest.json')))
  console.log('หมายเหตุ: ยังไม่มี MariaDB ใน ./runtime — ตัวติดตั้งจะไม่รวมไปด้วย (รัน npm run setup ก่อน dist ถ้าต้องการรวม) ผู้ใช้จะติดตั้งจากในโปรแกรมแทน');
