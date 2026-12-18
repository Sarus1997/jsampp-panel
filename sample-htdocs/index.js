echo(`
<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8">
  <title>JSAMPP</title>
</head>
<body style="font-family: system-ui; max-width: 640px; margin: 40px auto;">
  <h1>เซิร์ฟเวอร์ JSAMPP ทำงานแล้ว</h1>

  <p>เวลาตอนนี้: ${new Date().toLocaleString("th-TH")}</p>
  <p>ไฟล์นี้คือ <code>index.js</code> ในโฟลเดอร์ htdocs แก้แล้วรีเฟรชได้เลย</p>

  <ul>
    <li><a href="/hello.jhtml?name=Somchai">เทมเพลต .jhtml</a></li>
    <li><a href="/page.tsx?name=Somchai">TypeScript + JSX (.tsx)</a></li>
    <li><a href="/files.jsx">JSX (.jsx)</a></li>
    <li><a href="/module.mjs?name=Somchai">ES Module (.mjs)</a></li>
    <li><a href="/api.js">JSON API (.js)</a></li>
    <li><a href="/shop/">โปรเจกต์แยกโฟลเดอร์ (shop) — ตรรกะพกไปที่อื่นได้</a></li>
    <li><a href="/db-demo.js">ฐานข้อมูล MariaDB (สมุดบันทึก)</a></li>
    <li><a href="/spa-demo/">แอป SPA (static + เรียก API)</a></li>
  </ul>

  <p>จัดการฐานข้อมูลด้วย WhoDB: เปิดจากปุ่มในโปรแกรม JSAMPP Panel</p>
</body>
</html>
`);

console.log("มีคนเปิดหน้าแรก");