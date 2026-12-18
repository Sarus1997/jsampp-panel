import { applyPrefs, loadSharedPrefs, S } from './core/state.js';
import { initNavigation, route } from './router.js';
import { renderTopbar } from './components/topbar.js';
import { openCommandPalette } from './components/command-palette.js';

applyPrefs();
await loadSharedPrefs();
applyPrefs();
S.sideFilter = '';
initNavigation();

window.addEventListener('jsadmin:unauthorized', () => {
  S.auth.authenticated = false;
  S.auth.checked = true;
  route();
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (!S.auth.authenticated) return;
    e.preventDefault();
    openCommandPalette();
  }
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyPrefs(); renderTopbar(); });
window.addEventListener('hashchange', route);
route();