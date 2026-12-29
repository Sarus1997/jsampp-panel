const $ = (id) => document.getElementById(id);
const T = (k, v) => window.t(k, v);
const E = {
  installCard: $('install-card'), installText: $('install-text'), installBar: $('install-bar'), installBtn: $('install-btn'),
  updateCard: $('update-card'), updateTitle: $('update-title'), updateDot: $('update-dot'),
  error: $('error'), root: $('root'), log: $('log'),
  web: { mode: $('web-mode'), lamp: $('web-lamp'), text: $('web-text'), port: $('web-port'), toggle: $('web-toggle'), open: $('web-open') },
  php: { lamp: $('php-lamp'), text: $('php-text'), port: $('php-port'), toggle: $('php-toggle'), open: $('php-open') },
  maria: { lamp: $('maria-lamp'), text: $('maria-text'), port: $('maria-port'), toggle: $('maria-toggle') },
  admin: { lamp: $('admin-lamp'), text: $('admin-text'), open: $('admin-open') },
  startAll: $('start-all'), stopAll: $('stop-all'),
};
let S = null, selectedEngine = null;
const busy = new Set();

/* ---------- ข้อความแจ้งเตือนชั่วคราว (toast แบบ macOS) ---------- */
function toast(msg, kind = 'ok') {
  const box = $('toasts'); if (!box) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.setAttribute('role', 'status');
  const dot = document.createElement('i'); const txt = document.createElement('span'); txt.textContent = msg;
  el.append(dot, txt);
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 2600);
}
window.toast = toast;

function lamp(el, on, starting, label) {
  el.classList.toggle('on', on && !starting);
  el.classList.toggle('starting', !!starting);
  el.setAttribute('aria-label', label);
}
function showError(msg) { E.error.hidden = !msg; E.error.textContent = msg || ''; }
window.showError = showError;
const upText = (since) => (since ? ` · ${window.fmtUptime(Date.now() - since)}` : '');

function render(s) {
  $('about-version').textContent = s.appVersion || "";
  const previousWeb = S?.web;
  S = s;
  const { web, php, mariadb: m } = s;
  const webBusy = busy.has('web') || busy.has('all') || !!web.transition;
  const mariaBusy = busy.has('maria') || busy.has('all') || m.starting;

  // เว็บเซิร์ฟเวอร์
  const webUrl = `http://localhost:${web.port}`;
  const webTxt = web.transition === 'starting' ? T('stStarting') : web.transition === 'stopping' ? T('stStopping') : web.running ? T('stWebRun', { url: webUrl }) + upText(web.since) : T('stStopped');
  lamp(E.web.lamp, web.running, webBusy, webTxt);
  E.web.text.textContent = webTxt;
  if (web.running || (!E.web.port.matches(':focus') && previousWeb?.port !== web.port)) E.web.port.value = web.port;
  E.web.port.disabled = web.running || webBusy;
  if (web.running || !previousWeb) E.web.mode.value = web.nodeOnly ? 'node' : 'mixed';
  E.web.mode.disabled = webBusy || web.running;
  updateWebTitle();
  E.web.toggle.disabled = webBusy;
  E.web.toggle.textContent = web.running ? T('btnStop') : T('btnStart');
  E.web.toggle.classList.toggle('stop', web.running);
  E.web.open.disabled = !web.running || webBusy;
  E.root.textContent = '\u200E' + web.root + '\u200E'; E.root.title = web.root;   // LRM กันเครื่องหมาย \ / ไปอยู่ผิดฝั่งเมื่อข้อความตัดจากด้านซ้าย

  const phpBusy = busy.has('php') || busy.has('all') || !!php.transition;
  if (php.running || selectedEngine === null) selectedEngine = php.engine === 'apache' && php.apache ? 'apache' : 'cgi';
  $('php-engine').value = selectedEngine;
  $('php-engine').disabled = phpBusy || php.running;
  $('apache-option').disabled = !php.apache;
  const phpTxt = php.transition === 'starting' ? T('stStarting') : php.transition === 'stopping' ? T('stStopping')
    : php.running ? T('stWebRun', { url: 'http://localhost:' + php.port }) + upText(php.since)
    : T(php.installed ? 'stStopped' : 'stNotInstalled');
  lamp(E.php.lamp, php.running, phpBusy, phpTxt);
  E.php.text.textContent = phpTxt;
  if (!E.php.port.matches(':focus') || php.running) E.php.port.value = php.port;
  E.php.port.disabled = php.running || phpBusy;
  E.php.toggle.disabled = (!php.installed && !php.running) || phpBusy;
  E.php.toggle.textContent = php.running ? T('btnStop') : T('btnStart');
  E.php.toggle.classList.toggle('stop', php.running);
  E.php.open.disabled = !php.running || phpBusy;

  // MariaDB
  const ver = m.version ? ` · ${m.version}` : '';
  const mTxt = !m.installed ? (m.supported ? T('stNotInstalled') : T('stNoAuto'))
    : m.starting ? T('stStarting')
      : m.running ? T('stDbRun', { port: m.port }) + ver + upText(m.since) : T('stStopped') + ver;
  lamp(E.maria.lamp, m.running, m.starting, mTxt);
  E.maria.text.textContent = mTxt;
  if (!E.maria.port.matches(':focus') || m.running) E.maria.port.value = m.port;
  E.maria.port.disabled = m.running || mariaBusy;
  E.maria.toggle.textContent = m.running ? T('btnStop') : T('btnStart');
  E.maria.toggle.classList.toggle('stop', m.running);
  E.maria.toggle.disabled = !m.installed || mariaBusy || s.installing;

  // DB Studio has its own local listener, independent of the web mode.
  const ready = m.running && web.adminRunning;
  const available = m.running || (m.installed && (web.running || php.running));
  const locked = webBusy || phpBusy || mariaBusy || busy.has('admin') || s.installing;
  const aTxt = ready ? T('stAdminOk', { url: 'http://127.0.0.1:' + web.adminPort + '/jsadmin/' })
    : m.running ? T('adminReady') : !m.installed ? T('stNotInstalled') : available ? T('adminAuto') : T('stAdminNeed');
  lamp(E.admin.lamp, ready, busy.has('admin'), aTxt);
  E.admin.text.textContent = aTxt;
  E.admin.open.disabled = !available || locked;
  $('admin-port').disabled = web.adminRunning || web.running || php.running || locked;
  if(!$('admin-port').matches(':focus'))$('admin-port').value=web.adminPort;

  // เริ่ม/หยุดทั้งหมด
  const canStartAny = !web.running || (php.installed && !php.running) || (m.installed && !m.running && !m.starting);
  const allBusy = busy.size > 0 || !!web.transition || !!php.transition || m.starting || s.installing;
  E.startAll.disabled = !canStartAny || allBusy;
  E.stopAll.disabled = !(web.running || php.running || m.running) || allBusy;

  // ตัวติดตั้งครั้งแรก
  const need = m.supported && !m.installed;
  const cantAuto = !m.supported && !m.installed;
  E.installCard.hidden = !(need || s.installing || cantAuto);
  E.installBtn.hidden = cantAuto;
  E.installBtn.disabled = s.installing;
  E.installBar.hidden = !s.installing;
  if (!s.installing) E.installText.textContent = cantAuto ? T('installNoAuto') : T('installNeed');

  // แจ้งเตือนมีเวอร์ชันใหม่
  E.updateDot.hidden = !(s.update || s.nodeUpdate);
  const showNode = s.nodeUpdate && (!s.update || !m.installed);
  E.updateCard.hidden = (!showNode && (!s.update || !m.installed)) || s.installing;
  if (showNode) E.updateTitle.textContent = "Node.js · " + T("compNewer", { v:s.nodeUpdate });
  else if (s.update) E.updateTitle.textContent = T('updateCardTitle', { v: s.update.version });
  window.Updates?.onState(s);
}

/* ---------- บันทึกการทำงาน (กรอง/คัดลอกได้) ---------- */
const logs = [];
let logFilter = 'all';
const passes = (l) => logFilter === 'all' || (logFilter === 'warn' ? l.level !== 'info' : l.level === 'error');
function logRow({ time, level, msg }) {
  const row = document.createElement('div');
  row.className = `row ${level}-row`;
  const t = document.createElement('span'); t.className = 'time'; t.textContent = time;
  const m = document.createElement('span'); m.className = 'msg'; m.textContent = msg;
  row.append(t, m);
  return row;
}
function addLog(entry) {
  logs.push(entry); if (logs.length > 600) logs.shift();
  if (!passes(entry)) return;
  E.log.querySelector('.empty')?.remove();
  const stick = E.log.scrollTop + E.log.clientHeight >= E.log.scrollHeight - 24;
  E.log.append(logRow(entry));
  while (E.log.children.length > 600) E.log.firstChild.remove();
  if (stick) E.log.scrollTop = E.log.scrollHeight;
}
function redrawLog() {
  const rows = logs.filter(passes).map(logRow);
  if (rows.length) E.log.replaceChildren(...rows);
  else { const p = document.createElement('p'); p.className = 'empty'; p.textContent = T('logEmpty'); E.log.replaceChildren(p); }
  E.log.scrollTop = E.log.scrollHeight;
}
document.querySelectorAll('[data-log-filter]').forEach((b) => b.addEventListener('click', () => {
  logFilter = b.dataset.logFilter;
  document.querySelectorAll('[data-log-filter]').forEach((x) => x.classList.toggle('active', x === b));
  redrawLog();
}));
$('clear').addEventListener('click', () => { logs.length = 0; redrawLog(); });
$('copy-log').addEventListener('click', async () => {
  const text = logs.filter(passes).map((l) => `${l.time} [${l.level}] ${l.msg}`).join('\n');
  if (!text) return toast(T('logNothing'), 'warn');
  await window.api.copyText(text); toast(T('logCopied'));
});

/* ---------- ปุ่มเริ่ม/หยุด ---------- */
function wireToggle(key, btn, isRunning, start, stop) {
  btn.addEventListener('click', async () => {
    if (!S || btn.disabled || busy.has(key) || busy.has('all')) return;
    busy.add(key); btn.disabled = true; showError('');
    try {
      const job = isRunning() ? stop() : start();
      render(S);
      const r = await job;
      if (r && r.ok === false) showError(r.error);
    } catch (e) {
      showError(e.message || String(e));
    } finally {
      busy.delete(key);
      try { render(await window.api.getState()); }
      catch (e) { render(S); showError(e.message || String(e)); }
    }
  });
}
$('php-engine').addEventListener('change', () => { selectedEngine = $('php-engine').value; });
function updateWebTitle() {
  $('web-title').textContent = T(E.web.mode.value === 'node' ? 'nodeTitle' : 'webTitle');
}
function startSelectedWeb(port) {
  return window.api.startWeb(port, E.web.mode.value);
}
E.web.mode.addEventListener('change', updateWebTitle);
wireToggle('web', E.web.toggle, () => S.web.running, () => startSelectedWeb(E.web.port.value), () => window.api.stopWeb());
wireToggle('php', E.php.toggle, () => S.php.running, () => window.api.startPhp(E.php.port.value, selectedEngine), () => window.api.stopPhp());
wireToggle('maria', E.maria.toggle, () => S.mariadb.running, () => window.api.startMaria(E.maria.port.value), () => window.api.stopMaria());

async function runAll(start) {
  if (!S || busy.size || (start ? E.startAll.disabled : E.stopAll.disabled)) return;
  const webPort = E.web.port.value, phpPort = E.php.port.value, mariaPort = E.maria.port.value;
  if (start && S.php.installed && [webPort, S.web.adminPort, ...(S.mariadb.installed ? [mariaPort] : [])].map(Number).includes(Number(phpPort))) {
    return showError(T('phpPortConflict'));
  }
  busy.add('all'); render(S); showError('');
  try {
    const jobs = [];
    if (start) {
      if (!S.web.running) jobs.push(startSelectedWeb(webPort));
      if (S.php.installed && !S.php.running) jobs.push(window.api.startPhp(phpPort, selectedEngine));
      if (S.mariadb.installed && !S.mariadb.running && !S.mariadb.starting) jobs.push(window.api.startMaria(mariaPort));
    } else {
      if (S.web.running) jobs.push(window.api.stopWeb());
      if (S.php.running) jobs.push(window.api.stopPhp());
      if (S.mariadb.running) jobs.push(window.api.stopMaria());
    }
    const res = await Promise.all(jobs.map((j) => j.catch((e) => ({ ok: false, error: e.message }))));
    const bad = res.find((r) => r && r.ok === false);
    if (bad) showError(bad.error);
  } catch (e) { showError(e.message || String(e));
  } finally {
    busy.delete('all');
    try { render(await window.api.getState()); } catch (e) { render(S); showError(e.message || String(e)); }
  }
}
E.startAll.addEventListener('click', () => runAll(true));
E.stopAll.addEventListener('click', () => runAll(false));

E.web.open.addEventListener('click', () => window.api.openBrowser());
E.php.open.addEventListener('click', () => window.api.openPhp());
E.admin.open.addEventListener('click', async () => {
  if (!S || E.admin.open.disabled || busy.has('admin')) return;
  const port = E.maria.port.value;
  busy.add('admin');
  showError('');
  render(S);
  try {
    if (!S.mariadb.running) {
      const start = await window.api.startMaria(port);
      if (!start.ok) return showError(start.error);
    }
    const result = await window.api.openDbAdmin();
    if (result?.ok === false) showError(result.error);
  } catch (e) { showError(e.message); }
  finally {
    busy.delete('admin');
    render(await window.api.getState());
  }
});
$('maria-copy').addEventListener('click', async () => { await window.api.copyMariaPassword(); showError(''); toast(T('copiedPass')); });
$('open-folder').addEventListener('click', () => window.api.openFolder());
$('choose').addEventListener('click', async () => render(await window.api.chooseFolder()));

E.installBtn.addEventListener('click', async () => {
  showError('');
  E.installBar.value = 0; E.installBar.hidden = false; E.installBtn.disabled = true;
  try {
    const r = await window.api.install();
    if (r && r.ok === false) showError(r.error);
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    try { render(await window.api.getState()); }
    catch (e) { E.installBtn.disabled = false; showError(e.message || String(e)); }
  }
});

$('update-btn').addEventListener('click', () => window.Updates?.open());
$('update-more').addEventListener('click', () => window.Updates?.open());
$('update-now').addEventListener('click', () => window.Updates?.open({ focus: S?.update?.version, node:!S?.update && !!S?.nodeUpdate }));

window.api.onLog(addLog);
window.api.onStatus(render);
window.api.onInstall((x) => {
  E.installBar.hidden = false; E.installBar.value = x.pct; E.installText.textContent = `${x.pct}% — ${x.text}`;
  window.dispatchEvent(new CustomEvent('install:progress', { detail: x }));
});
window.addEventListener('prefs:change', () => { if (S) render(S); if (!logs.length) redrawLog(); });   // เปลี่ยนภาษา → วาดข้อความสถานะใหม่
setInterval(() => { if (S && (S.web.running || S.php.running || S.mariadb.running)) render(S); }, 30000);
window.api.getState().then(render);

$('portal-open').addEventListener('click',async()=>{try{const r=await window.api.openPortal();if(!r.ok)showError(r.error);}catch(e){showError(e.message);}});
const adminPort = $('admin-port');
adminPort.addEventListener('change', async () => {
  if (!S) return;
  const port = Number(adminPort.value);
  if (adminPort.disabled || port === S.web.adminPort) {
    adminPort.value = S.web.adminPort;
    return;
  }
  try {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      showError(T('adminPortRange'));
    } else if (port === Number(E.web.port.value) || port === S.web.port) {
      showError(T('adminPortConflict'));
    } else {
      const result = await window.api.setAdminPort(port);
      if (result.ok) {
        showError('');
        return;
      }
      showError(result.error);
    }
  } catch (e) {
    showError(e.message);
  }
  adminPort.value = S.web.adminPort;
});
