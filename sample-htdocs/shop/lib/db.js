// lib/db.js — ใช้ได้ทั้งใน JSAMPP และบนเซิร์ฟเวอร์ Node ทั่วไป
// ใน JSAMPP: ใช้ตัวแปร mariadb ที่โปรแกรมให้  | ที่อื่น: ต่อ MariaDB/MySQL ด้วย mysql2 ตามค่าใน environment
const DB = (typeof process !== 'undefined' && process.env.DB_NAME) || 'shop';
let pool;
async function query(sql, params) {
  if (typeof mariadb !== 'undefined') return mariadb.use(DB).query(sql, params);
  pool ??= require('mysql2/promise').createPool({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: DB, charset: 'utf8mb4', dateStrings: true,
  });
  return (await pool.query(sql, params))[0];
}
module.exports = { query };
