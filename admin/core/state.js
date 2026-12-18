export const enc = encodeURIComponent;

export const store = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem('jsadmin.' + k)) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('jsadmin.' + k, JSON.stringify(v));
    } catch { /* ignore quota error */ }
  },
};

export const S = {
  dir: '',
  auth: { checked: false, authenticated: false, username: 'root', isDefault: true },
  dbs: [],
  db: null,
  tables: [],
  table: null,
  tab: 'databases',
  pendingTab: null,
  key: null,
  pendingQ: null,
  pendingFilter: null,
  draft: null,
  timer: null,
  schema: null,
  sideFilter: '',
  schemaLoading: false,
  browse: {
    page: 1,
    limit: 25,
    sort: null,
    dir: 'asc',
    q: '',
    filters: [],
    showFilter: false,
    hiddenCols: [],
  },
};

import { SKINS } from './skins.js';

// ค่าธีม/ภาษาที่ตั้งไว้ในแผงควบคุม (ดึงมาตอนเปิดหน้า) — ถ้าผู้ใช้เลือกเองในหน้านี้ ค่าที่เลือกเองจะมาก่อน
export const shared = {};
export async function loadSharedPrefs() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const r = await fetch('/jsadmin/api/ui-prefs', { signal: controller.signal });
    if (r.ok) Object.assign(shared, await r.json());
  } catch { /* ใช้ค่าเริ่มต้น */ }
  finally { clearTimeout(timeout); }
}
const pick = (k, d) => store.get(k, shared[k] ?? d);
export const themePreference = () => ['light', 'dark', 'auto'].includes(pick('theme', 'auto')) ? pick('theme', 'auto') : 'auto';
export const motionPreference = () => ['full', 'calm', 'off'].includes(pick('motion', 'full')) ? pick('motion', 'full') : 'full';
export function effectiveTheme() {
  const want = themePreference();
  return want === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : want;
}
export const preferredSkin = () => SKINS.find((s) => s.id === pick('skin', 'macos')) || SKINS[0];
export const skinMeta = () => {
  const skin = preferredSkin();
  // Explicit light/dark/system always wins over a single-mode skin.
  return skin.modes.includes(effectiveTheme()) ? skin : SKINS[0];
};
export function setTheme(mode) {
  if (!['light', 'dark', 'auto'].includes(mode)) return;
  store.set('theme', mode);
  applyPrefs();
}
export function setSkin(id) {
  const skin = SKINS.find(s => s.id === id);
  if (!skin) return;
  store.set('skin', id);
  if (!skin.modes.includes(effectiveTheme())) store.set('theme', skin.modes[0]);
  applyPrefs();
}
export const fontSizes = ['85', '90', '100', '110', '125', '150'];
export function fontSize() {
  const value = store.get('fontSize', '100');
  return fontSizes.includes(value) ? value : '100';
}
export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.skin = skinMeta().id;
  root.dataset.accent = 'skin';
  root.dataset.motion = motionPreference();
  root.dataset.theme = effectiveTheme();
  root.dataset.fontSize = fontSize();
  root.dataset.density = store.get('density', 'normal');
  root.lang = pick('lang', 'th');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', effectiveTheme() === 'dark' ? '#1e1e20' : '#f5f5f7');
}

export const currentTable = () => S.tables.find((t) => t.name === S.table);
export const currentDb = () => S.dbs.find((d) => d.name === S.db);
export const hashFor = (db, table) => '#/' + [db, table].filter(Boolean).map(enc).join('/');

export function parseHash() {
  const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(x => { try { return decodeURIComponent(x); } catch { return x; } });
  return { db: p[0] || null, table: p[1] || null };
}

export function go(db, table) {
  location.hash = hashFor(db, table);
}

export function pushRecent(db, table) {
  if (!db || !table) return;
  const list = [
    { db, table },
    ...store.get('recent', []).filter((x) => !(x.db === db && x.table === table)),
  ].slice(0, 6);
  store.set('recent', list);
}