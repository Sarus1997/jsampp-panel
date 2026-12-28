import { initSidebarWidth } from './components/sidebar-width.js';
import { applyPrefs, loadSharedPrefs, S } from './core/state.js';
import { initNavigation, route } from './router.js';
import { renderTopbar } from './components/topbar.js';
import { openCommandPalette } from './components/command-palette.js';
import { getSchema, loadDbs, reloadTables } from './core/api.js';
import { renderSide } from './core/nav.js';
import { guard, toast } from './core/dom.js';

applyPrefs();
await loadSharedPrefs();
applyPrefs();
S.sideFilter = '';
initNavigation();
initSidebarWidth();

window.addEventListener('jsadmin:unauthorized', () => {
  S.auth.authenticated = false;
  S.auth.checked = true;
  route();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && S.auth.authenticated && S.tab === 'browse') {
    e.preventDefault();
    if (!e.repeat && !document.querySelector('dialog[open], .sheet td input:not([type=checkbox])')) route();
    return;
  }
  if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && S.auth.authenticated && S.tab === 'sql') {
    e.preventDefault();
    if (e.repeat || document.querySelector('dialog[open]')) return;
    guard(async () => {
      await loadDbs();
      if (S.db) { await reloadTables(); await getSchema(); }
      else renderSide();
      toast(document.documentElement.lang==='th'?'อัปเดตรายการฐานข้อมูลแล้ว':'Refreshed database objects');
    });
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (!S.auth.authenticated) return;
    e.preventDefault();
    openCommandPalette();
  }
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyPrefs(); renderTopbar(); });
window.addEventListener('hashchange', route);
route();
