// API ฝั่งเซิร์ฟเวอร์ เรียกจาก fetch('/api/users.js') ได้
header('Content-Type', 'application/json; charset=utf-8');
echo(JSON.stringify([{ id: 1, name: 'สมชาย' }, { id: 2, name: 'สมหญิง' }]));
