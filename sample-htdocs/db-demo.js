// ตัวอย่างใช้ MariaDB: สมุดบันทึกง่ายๆ  (ต้องกด "เริ่ม" ที่แถว MariaDB ในโปรแกรมก่อน)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const page = (body) => echo(`<!DOCTYPE html><meta charset="utf-8"><title>Notes</title>
<body style="font-family:system-ui;max-width:640px;margin:40px auto">${body}`);

try {
  await mariadb.query('CREATE DATABASE IF NOT EXISTS demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  const demo = mariadb.use('demo');
  await demo.query(`CREATE TABLE IF NOT EXISTS notes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    text VARCHAR(500) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);

  if ($_SERVER.method === 'POST' && $_POST.text) {
    await demo.query('INSERT INTO notes (text) VALUES (?)', [$_POST.text]); // ใช้ ? เสมอ ห้ามต่อสตริง SQL เอง
    header('Location', '/db-demo.js');
    status(303);
    return;
  }

  const rows = await demo.query('SELECT * FROM notes ORDER BY id DESC');
  page(`<h1>บันทึกย่อ (MariaDB)</h1>
<form method="post"><input name="text" required placeholder="พิมพ์ข้อความ"> <button>เพิ่ม</button></form>
<ul>${rows.map((r) => `<li>${esc(r.text)} <small>${esc(r.created_at)}</small></li>`).join('')}</ul>
<p>ดู/แก้ตารางนี้ใน WhoDB · <a href="/">หน้าแรก</a></p>`);
} catch (e) {
  status(500);
  page(`<h1>เชื่อมต่อ MariaDB ไม่ได้</h1><p>${esc(e.message)}</p><p><a href="/">หน้าแรก</a></p>`);
}
