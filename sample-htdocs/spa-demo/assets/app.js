// โค้ดนี้ทำงานในเบราว์เซอร์ (เพราะโฟลเดอร์ spa-demo ตั้ง mode: static)
const BASE = '/spa-demo';
const app = document.getElementById('app');
const routes = {
  '/': () => '<h1>หน้าแรก</h1><p>ไฟล์ app.js นี้ถูกส่งให้เบราว์เซอร์ ไม่ได้รันบนเซิร์ฟเวอร์</p>',
  '/about': () => '<h1>เกี่ยวกับ</h1><p>ลองกด Refresh หน้านี้ เซิร์ฟเวอร์จะส่ง index.html ให้ (SPA fallback)</p>',
  '/users': async () => {
    const users = await (await fetch('/api/users.js')).json();
    return '<h1>ผู้ใช้</h1><ul>' + users.map((u) => `<li>${u.name}</li>`).join('') + '</ul><p>ข้อมูลมาจาก /api/users.js ซึ่งรันบนเซิร์ฟเวอร์</p>';
  },
};
async function render() {
  const p = location.pathname.slice(BASE.length).replace(/\/$/, '') || '/';
  app.innerHTML = routes[p] ? await routes[p]() : '<h1>ไม่พบหน้านี้</h1>';
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a) { e.preventDefault(); history.pushState(null, '', a.getAttribute('href')); render(); }
});
addEventListener('popstate', render);
render();
