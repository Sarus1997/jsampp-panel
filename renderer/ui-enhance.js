// ธีม / ภาษา / อนิเมชัน / ตัวหน้าต่าง — ทุกอย่างบันทึกทันที และส่งต่อให้ DB Studio ใช้ธีมเดียวกัน
(() => {
  const STORAGE_KEY = 'jsadmin.ui.prefs.v2';
  const SKINS = window.JS_SKINS || [{ id: 'macos', th: 'macOS', en: 'macOS', modes: ['light', 'dark'], swatch: {} }];
  const skinOf = (id) => SKINS.find((s) => s.id === id) || SKINS[0];
  const reducedOS = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DEFAULTS = { skin: 'macos', theme: 'auto', accent: 'skin', lang: 'th', logSize: 'md', motion: reducedOS ? 'calm' : 'full', ambient: true };

  const loadPrefs = () => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { }
    // ค่าที่บันทึกไว้จากรุ่นก่อน (ยังไม่มี skin): สีน้ำเงินเดิมคือสีของธีม macOS อยู่แล้ว
    if (!saved.skin && saved.accent === 'blue') saved.accent = 'skin';
    return { ...DEFAULTS, ...saved };
  };
  let prefs = loadPrefs();
  const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const $$ = (sel) => document.querySelectorAll(sel);

  const resolveMode = () => {
    const want = prefs.theme === 'auto' ? (mqDark.matches ? 'dark' : 'light') : prefs.theme;
    const modes = skinOf(prefs.skin).modes;
    return modes.includes(want) ? want : modes[0];          // ธีมที่มีโหมดเดียว บังคับใช้โหมดนั้น
  };

  /* ---------- ตัวอย่างธีม (การ์ดเลือก) ---------- */
  const grid = document.getElementById('skin-grid');
  function buildSkinGrid() {
    if (!grid) return;
    grid.replaceChildren(...SKINS.map((s) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'skin-card'; b.dataset.skin = s.id;
      const pv = document.createElement('div'); pv.className = 'pv'; pv.dataset.pv = '';
      pv.innerHTML = '<i class="a"></i><i class="b"></i><i class="c"></i>';
      const name = document.createElement('b'); name.dataset.skinName = '';
      const sm = document.createElement('small'); sm.dataset.skinDesc = '';
      b.append(pv, name, sm);
      if (s.modes.length === 1) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = s.modes[0] === 'dark' ? '☾' : '☀'; b.append(tag); }
      b.addEventListener('click', (e) => setSkin(s.id, e));
      return b;
    }));
  }
  function paintSkinGrid(mode) {
    if (!grid) return;
    const th = prefs.lang === 'th';
    grid.querySelectorAll('.skin-card').forEach((b) => {
      const s = skinOf(b.dataset.skin);
      b.classList.toggle('active', s.id === prefs.skin);
      b.setAttribute('aria-pressed', String(s.id === prefs.skin));
      b.querySelector('[data-skin-name]').textContent = th ? s.th : s.en;
      b.querySelector('[data-skin-desc]').textContent = th ? s.dth : s.den;
      const m = s.modes.includes(mode) ? mode : s.modes[0];
      const [bg, surf, acc] = (s.swatch && s.swatch[m]) || ['#888', '#aaa', '#07f'];
      const pv = b.querySelector('[data-pv]');
      pv.style.background = bg;
      pv.querySelector('.a').style.background = surf;
      pv.querySelector('.b').style.background = acc;
      pv.querySelector('.c').style.background = surf;
    });
  }

  /* ---------- ใช้ค่าที่ตั้งไว้กับหน้าจอ ---------- */
  let saveTimer = null;
  function applyPrefs({ persist = true } = {}) {
    const skin = skinOf(prefs.skin);
    const mode = resolveMode();
    window.__lang = prefs.lang;
    root.dataset.skin = skin.id;
    root.dataset.theme = mode;
    root.dataset.accent = prefs.accent;
    root.dataset.logSize = prefs.logSize;
    root.dataset.motion = prefs.motion;
    root.dataset.glass = skin.glass ? '1' : '0';
    root.dataset.ambient = skin.ambient && prefs.ambient && prefs.motion !== 'off' ? '1' : '0';
    root.lang = prefs.lang;

    const dict = window.I18N[prefs.lang] || window.I18N.th;
    $$('[data-i18n]').forEach((el) => { const v = dict[el.dataset.i18n]; if (v) el.textContent = v; });

    $$('[data-i18n-title]').forEach((el) => { const v = dict[el.dataset.i18nTitle]; if (v) el.title = v; });
    $$('[data-set-theme]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setTheme === prefs.theme);
      b.disabled = skin.modes.length === 1;
    });
    $$('[data-set-accent]').forEach((b) => b.classList.toggle('active', b.dataset.setAccent === prefs.accent));
    $$('[data-set-logsize]').forEach((b) => b.classList.toggle('active', b.dataset.setLogsize === prefs.logSize));
    $$('[data-set-motion]').forEach((b) => b.classList.toggle('active', b.dataset.setMotion === prefs.motion));
    const lang = document.getElementById('lang-select'); if (lang) lang.value = prefs.lang;
    const amb = document.getElementById('ambient-switch');
    if (amb) { amb.setAttribute('aria-checked', String(!!prefs.ambient)); }
    const ambRow = document.getElementById('ambient-row'); if (ambRow) ambRow.hidden = !skin.ambient;
    const modeHint = document.getElementById('mode-hint');
    if (modeHint) modeHint.textContent = skin.modes.length === 1 ? window.t('modeLocked') : window.t('appearanceHint');
    paintSkinGrid(mode);

    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { }
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => window.api?.ui?.save(prefs).catch(() => { }), 250);   // ส่งให้ DB Studio
    }
    window.dispatchEvent(new CustomEvent('prefs:change', { detail: { ...prefs, mode } }));
  }

  // เปลี่ยนธีมแบบวงกลมขยายจากจุดที่คลิก (ใช้ View Transitions ถ้ามี และเปิดอนิเมชันเต็ม)
  function transition(change, ev) {
    if (!document.startViewTransition || prefs.motion !== 'full') { change(); return; }
    const x = ev?.clientX ?? innerWidth / 2, y = ev?.clientY ?? 0;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const vt = document.startViewTransition(() => change());
    vt.ready.then(() => root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 650, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' })).catch(() => { });
  }

  function setSkin(id, ev) {
    if (id === prefs.skin) return;
    transition(() => { prefs.skin = id; prefs.accent = 'skin'; applyPrefs(); }, ev);   // เลือกธีมใหม่ → ใช้สีเน้นของธีมนั้น
  }
  const set = (k, v, ev) => transition(() => { prefs[k] = v; applyPrefs(); }, ev);

  mqDark.addEventListener('change', () => { if (prefs.theme === 'auto') applyPrefs({ persist: false }); });

  /* ---------- Sheet แบบ macOS (ตั้งค่า / อัปเดต) ---------- */
  function closeSheet(dialog) {
    if (!dialog?.open || dialog.classList.contains('closing')) return;
    dialog.classList.add('closing');
    let finished = false;
    const finish = () => { if (finished) return; finished = true; dialog.classList.remove('closing'); dialog.close(); };
    dialog.addEventListener('animationend', (e) => { if (e.target === dialog) finish(); }, { once: true });
    setTimeout(finish, 420);   // กันกรณีอนิเมชันถูกปิด/ไม่ยิง animationend แล้วหน้าต่างค้าง
  }
  window.openSheet = (dialog) => { if (dialog && !dialog.open) dialog.showModal(); };
  window.closeSheet = closeSheet;
  $$('dialog.sheet').forEach((d) => {
    d.addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(d); });
    d.addEventListener('click', (e) => { if (e.target === d) closeSheet(d); });
    d.querySelectorAll('[data-close-sheet]').forEach((b) => b.addEventListener('click', () => closeSheet(d)));
  });
  async function paintSecurity() {
    const ul = document.getElementById('sec-list'); if (!ul || !window.api?.securityCheck) return;
    let checks = []; try { checks = await window.api.securityCheck(); } catch { return; }
    ul.replaceChildren(...checks.map((c) => {
      const li = document.createElement('li'); li.className = c.ok ? 'ok' : 'bad';
      const i = document.createElement('i'); i.textContent = c.ok ? '✓' : '!';
      const key = { web: 'secWeb', db: 'secDb', rootpw: 'secRoot', studiopw: c.ok ? 'secStudio' : 'secStudioBad', lock: 'secLock' }[c.id];
      const s = document.createElement('span'); s.textContent = window.t(key);
      li.append(i, s); return li;
    }));
  }
  window.addEventListener('prefs:change', () => { if (document.getElementById('settings-dialog')?.open) paintSecurity(); });
  document.getElementById('about-btn').addEventListener('click', () => {
    window.openSheet(document.getElementById('about-dialog'));
  });
  document.getElementById('settings-btn')?.addEventListener('click', () => { window.openSheet(document.getElementById('settings-dialog')); paintSecurity(); });

  /* ---------- ตัวหน้าต่าง ---------- */
  const plat = window.api?.platform || 'win32';
  root.dataset.platform = plat;
  if (plat === 'darwin') root.dataset.vibrancy = '1';
  root.classList.add('window-active');
  window.addEventListener('focus', () => root.classList.add('window-active'));
  window.addEventListener('blur', () => root.classList.remove('window-active'));
  document.getElementById('win-close')?.addEventListener('click', () => window.api?.win?.close());
  document.getElementById('win-min')?.addEventListener('click', () => window.api?.win?.minimize());
  document.getElementById('win-max')?.addEventListener('click', () => window.api?.win?.maximize());
  const scroller = document.getElementById('scroller');
  const bar = document.querySelector('.titlebar');
  scroller?.addEventListener('scroll', () => {
    const y = scroller.scrollTop;
    bar?.classList.toggle('scrolled', y > 6);
    const c = bar?.querySelector('.title-center');
    if (c) c.style.opacity = Math.min(1, Math.max(0, (y - 20) / 40));
  }, { passive: true });

  /* ---------- ปุ่มต่างๆ ---------- */
  document.getElementById('theme-quick-btn')?.addEventListener('click', (e) => {
    if (skinOf(prefs.skin).modes.length === 1) { // ธีมโหมดเดียว: ปุ่มนี้สลับไปธีมถัดไปแทน
      const i = SKINS.findIndex((s) => s.id === prefs.skin);
      return setSkin(SKINS[(i + 1) % SKINS.length].id, e);
    }
    set('theme', resolveMode() === 'dark' ? 'light' : 'dark', e);
  });
  $$('[data-set-theme]').forEach((b) => b.addEventListener('click', (e) => set('theme', b.dataset.setTheme, e)));
  $$('[data-set-accent]').forEach((b) => b.addEventListener('click', () => { prefs.accent = b.dataset.setAccent; applyPrefs(); }));
  $$('[data-set-logsize]').forEach((b) => b.addEventListener('click', () => { prefs.logSize = b.dataset.setLogsize; applyPrefs(); }));
  $$('[data-set-motion]').forEach((b) => b.addEventListener('click', () => { prefs.motion = b.dataset.setMotion; applyPrefs(); }));
  document.getElementById('ambient-switch')?.addEventListener('click', () => { prefs.ambient = !prefs.ambient; applyPrefs(); });
  document.getElementById('lang-select')?.addEventListener('change', (e) => { prefs.lang = e.target.value; applyPrefs(); });

  window.UI = { get prefs() { return prefs; }, skinOf };
  buildSkinGrid();
  applyPrefs();
})();
