import { S, enc, currentDb, currentTable, parseHash, pushRecent } from './core/state.js';
import { t } from './core/i18n.js';
import { $, el, fmtBytes, fmtNum, guard, icon } from './core/dom.js';
import { api, authStatus } from './core/api.js';
import { navHooks, tabsFor } from './core/nav.js';
import { renderTopbar } from './components/topbar.js';
import { renderSide } from './components/sidebar.js';
import { renderLoginView, showAuthChange, clearAuthChange } from './components/auth.js';
import { views } from './views/index.js';

const TAB_ICONS = {"browse": "table", "structure": "col", "sql": "sql", "t_search": "search", "insert": "plus", "export": "up", "s_export": "up", "import": "down", "s_import": "down", "t_priv": "key", "users": "key", "ops": "gear", "s_settings": "gear", "t_track": "view", "t_trig": "bolt", "databases": "db", "status": "chart", "monitor": "chart", "s_replication": "refresh", "s_variables": "sql", "s_charsets": "globe", "s_engines": "server", "s_plugins": "bolt", "process": "server", "server": "server", "tables": "table", "search": "search"};
let routeSeq = 0;
let routing = false;
// Keep only recent view state in this authenticated tab. Never cache result rows.
const tableViews = new Map();
const sqlDrafts = new Map();
function remember(map,key,value) {
  map.delete(key);
  map.set(key,value);
  if(map.size>24) map.delete(map.keys().next().value);
}

function showLoginScreen() {
  tableViews.clear();
  sqlDrafts.clear();
  S.key = S.draft = S.pendingFilter = S.pendingQ = null;
  routing = false;
  clearInterval(S.timer);
  S.timer = null;
  document.querySelector('.app')?.classList.add('is-login');
  $('#main').inert = false;
  $('#main').setAttribute('aria-busy','false');
  $('#side').replaceChildren();
  renderTopbar();
  renderLoginView(() => route());
}

export function renderMain() {
  if (routing || !S.auth.authenticated) return;
  clearInterval(S.timer);
  S.timer = null;
  const main = $('#main');
  const previous = main.querySelector('textarea.sql[data-draft-key]');
  if (previous) {
    sqlDrafts.delete(previous.dataset.draftKey);
    if (previous.value.length <= 200000) remember(sqlDrafts,previous.dataset.draftKey,previous.value);
  }
  if (S.tab==='sql' && S.draft == null) S.draft=sqlDrafts.get(S.key) ?? null;
  main.replaceChildren();
  main.inert = false;
  main.setAttribute('aria-busy','false');
  const box = el('div', { class: 'panel', 'aria-busy':'true' });
  const tInfo = currentTable();
  const dInfo = currentDb();
  const subBadge = S.table
    ? el('span', { class: 'badge' }, tInfo?.type === 'view' ? 'VIEW' : `${tInfo?.engine || 'Table'} · ~${fmtNum(tInfo?.rows)}`)
    : S.db
      ? el('span', { class: 'badge' }, `${S.tables.length} ${t('col_tbl')} · ${fmtBytes(dInfo?.size)}`)
      : null;

  main.append(
    el('div', { class: 'head-row' },
      el('h1', {}, S.db ? S.db : t('server_title'), S.table ? [' › ', S.table] : ''),
      subBadge),
    el('div', { class: 'tabs', role: 'tablist' }, tabsFor().map(([id, label]) =>
      el('button', {
        class: 'tab' + (S.tab === id ? ' on' : ''),
        role: 'tab',
        'aria-selected': String(S.tab === id),
        onclick: () => { if (S.tab !== id) { S.tab = id; renderMain(); } },
      }, icon(TAB_ICONS[id] || 'table', 14), ' ', label))),
    box
  );

  const tab = S.tab;
  const loading = el('div', { class: 'studio-loading', role:'status' }, document.documentElement.lang==='th'?'กำลังโหลด…':'Loading…');
  box.append(loading);
  Promise.resolve().then(() => { if (box.isConnected) return views[tab](box); }).catch(e => {
    if (!box.isConnected) return;
    box.replaceChildren(el('div',{class:'banner',role:'alert'},e.message),
      el('button',{class:'primary',onclick:renderMain},t('retry')));
  }).finally(() => { loading.remove(); box.setAttribute('aria-busy','false'); });
}

export async function route() {
  const seq = ++routeSeq;
  const app = $('.app');
  clearAuthChange();
  routing = true;
  clearInterval(S.timer); S.timer = null;
  const main = $('#main');
  main.inert = true;
  main.setAttribute('aria-busy','true');
  try {
    if (!S.auth.checked) {
      const st = await authStatus();
      if (seq !== routeSeq) return;
      S.auth = { checked: true, ...st };
    }
    if (!S.auth.authenticated) {
      showLoginScreen();
      return;
    }
    const h = parseHash();
    const dbs = await api('databases');
    if (seq !== routeSeq) return;
    if (h.db && !dbs.some((x) => x.name === h.db)) {
      location.hash = '#/';
      return;
    }
    const tables = h.db ? await api('tables?db=' + enc(h.db)) : [];
    if (seq !== routeSeq) return;
    S.dbs = dbs; S.db = h.db; S.tables = tables;

    S.table = h.table && S.tables.some((tb) => tb.name === h.table) ? h.table : null;
    if (S.db && S.table) pushRecent(S.db, S.table);

    const key = JSON.stringify([S.db,S.table]);
    if (key !== S.key) {
      if (S.key && S.browse.layout) remember(tableViews,S.key,S.browse);
      S.key = key;
      S.schema = null;
      const prior = S.pendingFilter || S.pendingQ != null ? null : tableViews.get(key);
      S.browse = prior || {
        page: 1,
        limit: S.browse.limit,
        sort: null,
        dir: 'asc',
        q: S.pendingQ || '',
        filters: S.pendingFilter ? [S.pendingFilter] : [],
        showFilter: Boolean(S.pendingFilter),
        hiddenCols: [],
      };
      S.tab = S.pendingTab || tabsFor()[0][0];
    }
    S.pendingTab = null;
    S.pendingQ = null;
    S.pendingFilter = null;
    if (!tabsFor().some((x) => x[0] === S.tab)) S.tab = tabsFor()[0][0];

    routing = false;
    const entering = app.classList.contains('is-login');
    app.classList.remove('is-login');
    renderSide();
    renderTopbar();
    renderMain();
    if (entering) showAuthChange('in');
  } catch (e) {
    if (seq !== routeSeq) return;
    routing = false;
    if (e.status === 401) {
      showLoginScreen();
      return;
    }
    app.classList.remove('is-login');
    main.inert = false; main.setAttribute('aria-busy','false');
    renderTopbar();
    $('#side').replaceChildren(
      el('div', { class: 'brand' },
        el('div', { class: 'brand-left' }, el('div', { class: 'brand-logo' }, 'JS'), el('strong', {}, 'DB Studio')))
    );
    $('#main').replaceChildren(
      el('h1', {}, t('conn_err')),
      el('div', { class: 'banner', role: 'alert' }, e.message),
      el('p', { class: 'bar' }, el('button', { class: 'primary', onclick: route }, t('retry')))
    );
  }
}

export function initNavigation() {
  navHooks.route = route;
  navHooks.renderMain = renderMain;
  navHooks.renderSide = renderSide;
  navHooks.renderTopbar = renderTopbar;
}
