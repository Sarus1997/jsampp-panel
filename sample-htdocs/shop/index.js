// หน้าเว็บของ JSAMPP: บางๆ แค่รับค่า -> เรียกตรรกะใน lib/ -> echo
// (ตรรกะใน lib/ ไม่รู้จัก echo / $_GET จึงเอาไปใช้บนเซิร์ฟเวอร์ Node ทั่วไปได้ ดู README หัวข้อ "เขียนให้พกไปที่อื่นได้")
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
try {
  await mariadb.query(
    "CREATE DATABASE IF NOT EXISTS shop CHARACTER SET utf8mb4",
  ); // เฉพาะตอนพัฒนาใน JSAMPP — บนเซิร์ฟเวอร์จริงสร้างฐานข้อมูลไว้ล่วงหน้า
  const products = require("./lib/products");
  if ($_SERVER.method === "POST" && $_POST.name) {
    await products.add($_POST.name, Number($_POST.price) || 0);
    header("Location", "/shop/");
    status(303);
    return;
  }
  const rows = await products.list(Number($_GET.min || 0));
  echo(`<!DOCTYPE html><meta charset="utf-8"><title>Shop</title><body style="font-family:system-ui;max-width:640px;margin:40px auto">
<h1>สินค้า</h1>
<form method="post"><input name="name" required placeholder="ชื่อสินค้า"> <input name="price" type="number" step="0.01" placeholder="ราคา"> <button>เพิ่ม</button></form>
<ul>${rows.map((r) => `<li>${esc(r.name)} — ${esc(r.price)}</li>`).join("")}</ul><p><a href="/">หน้าแรก</a></p>`);
} catch (e) {
  status(500);
  echo(
    `<meta charset="utf-8"><h1>เชื่อมต่อ MariaDB ไม่ได้</h1><p>${esc(e.message)}</p>`,
  );
}
