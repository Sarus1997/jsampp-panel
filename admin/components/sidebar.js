import { favorites, objectActions } from './side-actions.js';
import { S, store, hashFor, enc } from '../core/state.js';
import { t } from '../core/i18n.js';
import { $, el, icon } from '../core/dom.js';
import { api, getSchema } from '../core/api.js';
import { goTab } from '../core/nav.js';

const dbTablesCache = new Map();
const dbLoading = new Set();
const dbErrors = new Map();
let filterTimer;
let lastFilter = '';
const collapsedMatches = new Set();
let lastAutoDb = null;
let lastAutoTableKey = null;

function getOpenDbs() {
  const saved = store.get('side_open_dbs', {});
  return saved && typeof saved === 'object' ? { ...saved } : {};
}

function setDbOpen(dbName, isOpen) {
  const map = getOpenDbs();
  map[dbName] = isOpen;
  store.set('side_open_dbs', map);
}

function getClosedGroups() {
  const saved = store.get('side_closed_groups', {});
  return saved && typeof saved === 'object' ? { ...saved } : {};
}

function toggleGroup(key) {
  const map = getClosedGroups();
  map[key] = !map[key];
  store.set('side_closed_groups', map);
  renderSide();
}

function ensureDbTables(dbName) {
  if (dbLoading.has(dbName)) return;
  dbLoading.add(dbName);
  api('tables?db=' + enc(dbName))
    .then((tbls) => {
      dbTablesCache.set(dbName, Array.isArray(tbls) ? tbls : []);
    })
    .catch((e) => { dbErrors.set(dbName,e.message); })
    .finally(() => {
      dbLoading.delete(dbName);
      renderSide();
    });
}

function groupHeader(key, label, isClosed, extraBtn = null) {
  return el('div', { class: 'grp grp-tog' + (isClosed ? ' collapsed' : '') },
    el('button', {
      type: 'button',
      class: 'grp-btn',
      'aria-expanded': String(!isClosed),
      onclick: () => toggleGroup(key),
    },
      el('span', { class: 'grp-caret' }, isClosed ? '▸' : '▾'),
      el('span', {}, label)),
    extraBtn || null);
}

function caret(open) {
  return el('span', {
    class: 'tree-caret',
    'aria-hidden': 'true',
    style: 'display:inline-block;transform:rotate(' + (open ? 90 : 0) + 'deg)',
  }, '▸');
}

// renderSide replaces the tree. Capture the visible height before a reversal.
function treeSnapshot(side) {
  if (!side.animate || ['off', 'calm'].includes(document.documentElement.dataset.motion)
      || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const rows = new Map();
  for (const link of side.querySelectorAll('.side-row > a')) {
    const row = link.parentElement;
    const list = row.nextElementSibling;
    const arrow = row.querySelector('.tree-caret');
    const open = link.getAttribute('aria-expanded') === 'true';
    const moving = !!list?.treeMotion;
    if (moving) {
      list.treeMotion.onfinish = null;
    }
    rows.set(link.hash, {
      list, open, moving,
      angle: arrow && (moving ? getComputedStyle(arrow).transform : arrow.style.transform),
      from: list && frameFor(list),
    });
  }
  return rows;
}

function frameFor(list) {
  const { height, marginTop, marginBottom, opacity } = getComputedStyle(list);
  return { height, marginTop, marginBottom, opacity };
}

function animateTree(side, previous) {
  if (!previous?.size) return;
  const folded = { height: '0px', marginTop: '0px', marginBottom: '0px', opacity: 0 };
  for (const link of side.querySelectorAll('.side-row > a[aria-expanded]')) {
    const old = previous.get(link.hash);
    if (!old) continue;
    const row = link.parentElement;
    const list = row.nextElementSibling;
    const open = !!list;
    if (open === old.open && !old.moving && !(list?.childElementCount && !old.list?.childElementCount)) continue;
    const timing = { duration: open ? 245 : 185, easing: 'cubic-bezier(.22,.8,.24,1)' };
    const arrow = row.querySelector('.tree-caret');
    if (arrow) arrow.animate([
      { transform: old.angle || 'rotate(0deg)' },
      { transform: arrow.style.transform },
    ], timing);

    const branch = list || old.list;
    if (!branch) continue;
    // Keep the outgoing list visible but inaccessible until it folds away.
    if (!open) {
      branch.treeMotion?.cancel();
      branch.inert = true;
      row.after(branch);
    }
    const target = open ? frameFor(branch) : folded;
    branch.style.overflow = 'clip';
    const motion = branch.animate([old.from || folded, target], timing);
    branch.treeMotion = motion;
    motion.onfinish = () => {
      delete branch.treeMotion;
      if (open) branch.style.removeProperty('overflow');
      else branch.remove();
    };
  }
}


function dbItem(d, q, openDbs, openColsMap) {
  const isCur = d.name === S.db;
  const cachedTables = isCur ? S.tables : dbTablesCache.get(d.name);
  const allTables = Array.isArray(cachedTables) ? cachedTables : [];
  const tblMatches = allTables.filter((tb) => !q || tb.name.toLowerCase().includes(q));
  const dbNameMatched = !q || d.name.toLowerCase().includes(q);

  if (q && !dbNameMatched && !tblMatches.length) return null;

  const hasExpandable = Number(d.tables) > 0 || allTables.length > 0;
  const isOpen = hasExpandable && (q ? tblMatches.length > 0 && !collapsedMatches.has(d.name) : Boolean(openDbs[d.name]));
  function toggleDb(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!isOpen) dbErrors.delete(d.name);
    if (q) {
      if (isOpen) collapsedMatches.add(d.name);
      else collapsedMatches.delete(d.name);
    } else {
      setDbOpen(d.name, !isOpen);
    }
    renderSide();
  }

  const isLoading = isOpen && !isCur && !dbTablesCache.has(d.name) && dbLoading.has(d.name);

  if (isOpen && !isCur && !dbTablesCache.has(d.name) && !dbErrors.has(d.name)) {
    ensureDbTables(d.name);
  }

  const activeCols = (isCur && S.table && S.schema?.db === S.db) ? S.schema.tables?.[S.table]?.columns : null;
  const colKey = `${d.name}.${S.table}`;

  return el('li', {},
    el('div', { class: 'side-row' + (isCur && !S.table ? ' on' : '') },
      hasExpandable ? el('button', {
        type: 'button',
        class: 'side-tog',
        'aria-expanded': String(isOpen),
        title: isOpen ? 'พับเก็บ' : 'กางออก',
        onclick: toggleDb,
      }, caret(isOpen)) : null,
      el('a', {
        ...objectActions(d.name,null,renderSide),
        href: hashFor(d.name),
        class: (isCur && !S.table ? 'on ' : '') + 'has-tog',
        'aria-expanded': hasExpandable ? String(isOpen) : null,
        onclick: (e) => {
          if (!hasExpandable || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          // The router opens a newly selected database. Toggle in place otherwise.
          if (!isOpen && !isCur) return;
          if (q && !tblMatches.length) return;
          toggleDb(e);
        },
      },
        el('span', { class: 'lbl' }, icon('db', 13), ' ', d.name),
        el('small', {}, d.tables))),
    isOpen ? el('ul', { class: 'tbls' },
      dbErrors.has(d.name) && !isCur ? el('li',{},el('button',{class:'sm',title:dbErrors.get(d.name),onclick:()=>{dbErrors.delete(d.name);ensureDbTables(d.name);renderSide();}},t('retry'))) : isLoading
        ? el('li', { class: 'muted' }, el('small', {}, '...'))
        : tblMatches.map((tb) => {
          const isCurTbl = isCur && tb.name === S.table;
          const showColsToggle = isCurTbl && activeCols;
          const isColsOpen = showColsToggle && openColsMap[colKey] !== false;

          function toggleColumns(e) {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            store.set('side_open_cols', { ...openColsMap, [colKey]: !isColsOpen });
            renderSide();
          }

          return el('li', {},
            el('div', { class: 'side-row' + (isCurTbl ? ' on' : '') },
              showColsToggle ? el('button', {
                type: 'button',
                class: 'side-tog',
                'aria-expanded': String(isColsOpen),
                title: isColsOpen ? 'พับเก็บ' : 'กางออก',
                onclick: toggleColumns,
              }, caret(isColsOpen)) : null,
              el('a', {
                ...objectActions(d.name,tb.name,renderSide),
                href: hashFor(d.name, tb.name),
                'aria-expanded': showColsToggle ? String(isColsOpen) : null,
                onclick: showColsToggle ? toggleColumns : null,
                class: (isCurTbl ? 'on ' : '') + (showColsToggle ? 'has-tog' : ''),
              },
                el('span', { class: 'lbl' }, icon(tb.type === 'view' ? 'view' : 'table', 12), ' ', tb.name),
                el('small', {}, tb.type === 'view' ? 'view' : (tb.rows ?? '')))),
            isColsOpen ? el('ul', { class: 'cols-tree' },
              el('li', { class: 'cols-hdr' }, `${t('cols_hdr')} (${activeCols.length})`),
              activeCols.map((c) => el('li', {},
                el('a', {
                  href: hashFor(d.name, tb.name),
                  title: `${c.name} (${c.type})`,
                  onclick: (e) => { e.preventDefault(); goTab(d.name, tb.name, 'structure'); },
                },
                  el('span', { class: 'lbl' }, icon('col', 11), ' ', c.name),
                  c.key === 'PRI'
                    ? el('span', { class: 'col-pk' }, 'PK')
                    : el('small', {}, (c.dataType || c.type).split('(')[0]))))) : null);
        })) : null);
}

export function renderSide() {
  if (!S.auth.authenticated) return;
  const filterValue = typeof S.sideFilter === 'string' ? S.sideFilter : '';
  S.sideFilter = filterValue;
  const q = filterValue.trim().toLowerCase();
  if (q !== lastFilter) {
    collapsedMatches.clear();
    lastFilter = q;
  }
  const user = S.dbs.filter((d) => !d.system);
  const sys = S.dbs.filter((d) => d.system);
  const recent = store.get('recent', []).filter((r) => S.dbs.some((d) => d.name === r.db));

  if (S.db) {
    dbTablesCache.set(S.db, S.tables);
    if (S.db !== lastAutoDb) {
      lastAutoDb = S.db;
      collapsedMatches.delete(S.db);
      setDbOpen(S.db, true);
    }
  } else {
    lastAutoDb = null;
  }

  const curTblKey = S.db && S.table ? `${S.db}.${S.table}` : null;
  if (curTblKey && curTblKey !== lastAutoTableKey) {
    lastAutoTableKey = curTblKey;
    const colsMap = store.get('side_open_cols', {});
    if (colsMap[curTblKey] === false) {
      store.set('side_open_cols', { ...colsMap, [curTblKey]: true });
    }
  } else if (!curTblKey) {
    lastAutoTableKey = null;
  }

  if (S.db && S.table && (!S.schema || S.schema.db !== S.db) && !S.schemaLoading) {
    S.schemaLoading = true;
    getSchema()
      .then(() => { S.schemaLoading = false; renderSide(); })
      .catch(() => { S.schemaLoading = false; });
  }

  const openDbs = getOpenDbs();
  const openColsMap = store.get('side_open_cols', {});
  const closedGroups = getClosedGroups();

  const searchInp = el('input', {
    class: 'side-search',
    type: 'search',
    name: 'side-filter',
    autocomplete: 'off',
    value: filterValue,
    placeholder: t('side_filter'),
    'aria-label': t('side_filter'),
    oninput: (e) => {
      S.sideFilter = typeof e.target?.value === 'string' ? e.target.value : '';
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => renderSide(), 120);
    },
  });

  const userItems = user.map((d) => dbItem(d, q, openDbs, openColsMap)).filter(Boolean);
  const sysItems = sys.map((d) => dbItem(d, q, openDbs, openColsMap)).filter(Boolean);

  const recentClosed = !q && Boolean(closedGroups.recent);
  const userClosed = !q && Boolean(closedGroups.user);
  const sysClosed = !q && Boolean(closedGroups.sys);

  const recentNodes = (!q && recent.length)
    ? [
      groupHeader('recent', t('side_recent'), recentClosed),
      !recentClosed
        ? el('ul', { class: 'dbs' }, recent.slice(0, 4).map((r) => el('li', {},
          el('a', { ...objectActions(r.db,r.table,renderSide), href: hashFor(r.db, r.table), class: S.db === r.db && S.table === r.table ? 'on' : '' },
            el('span', { class: 'lbl' }, icon('table', 12), ` ${r.db}.${r.table}`)))))
        : null,
    ].filter(Boolean)
    : [];

  const pins = favorites().filter(x => S.dbs.some(d => d.name === x.db)
    && (!q || [x.db,x.table].join('.').toLowerCase().includes(q)));
  const closed = !q && Boolean(closedGroups.favorites);
  const nodes = [
    el('div', { class: 'brand' },
      el('div', { class: 'brand-left' }, el('div', { class: 'brand-logo' }, 'JS'), el('strong', {}, 'DB Studio')),
      el('span', { class: 'sub' }, 'MariaDB')),
    searchInp,
    el('a', { href: '#/', class: !S.db ? 'on' : '' }, el('span', { class: 'lbl' }, icon('server', 14), ' ', t('server'))),
    pins.length ? groupHeader('favorites',document.documentElement.lang === 'th' ? 'รายการโปรด' : 'Favorites',closed) : null,
    pins.length && !closed ? el('ul',{class:'dbs favorite-list'},pins.map(({db,table}) =>
      el('li',{},el('a',{...objectActions(db,table,renderSide),href:hashFor(db,table),
        class:S.db===db && S.table===table?'on':''},
        el('span',{class:'lbl'},'★ ',table ? db+'.'+table : db))))) : null,
    ...recentNodes,
    groupHeader('user', t('side_user_dbs'), userClosed, el('button', {
      type: 'button',
      class: 'side-btn',
      onclick: (e) => { e.stopPropagation(); goTab(null, null, 'databases'); },
    }, t('side_new'))),
    !userClosed
      ? el('ul', { class: 'dbs' }, userItems.length ? userItems : el('li', { class: 'muted' }, el('small', {}, q ? t('side_not_found') : t('side_none'))))
      : null,
    groupHeader('sys', t('side_sys_dbs'), sysClosed),
    !sysClosed ? el('ul', { class: 'dbs sys' }, sysItems) : null,
  ].filter(Boolean);

  const side = $('#side'), old = side.querySelector('.side-search');
  const focused = old && document.activeElement===old;
  const pos = focused ? [old.selectionStart,old.selectionEnd] : null;
  const scroll = side.scrollTop;
  const previous = treeSnapshot(side);
  side.replaceChildren(...nodes);
  animateTree(side, previous);
  if (focused) { searchInp.focus({preventScroll:true}); searchInp.setSelectionRange(...pos); }
  side.scrollTop = scroll;
}