// ตรรกะของแอป: ไม่รู้จัก echo / $_GET — รับค่าเข้า คืนข้อมูลออก จึงย้ายไปที่ไหนก็ได้
const db = require('./db');
async function ensure() { await db.query('CREATE TABLE IF NOT EXISTS products (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100), price DECIMAL(10,2))'); }
async function add(name, price) { await ensure(); await db.query('INSERT INTO products (name, price) VALUES (?, ?)', [name, price]); }
async function list(min = 0) { await ensure(); return db.query('SELECT * FROM products WHERE price >= ? ORDER BY id', [min]); }
module.exports = { add, list };
