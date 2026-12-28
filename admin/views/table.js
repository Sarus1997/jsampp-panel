import { S, enc, currentTable, go } from '../core/state.js';
import { FILTER_OPS, LENGTH_DEFAULTS, TYPES } from '../core/constants.js';
import { t } from '../core/i18n.js';
import { el, put, dialog, downloadText, fmtNum, guard, toast } from '../core/dom.js';
import { api, blobUrlFor, loadDbs, reloadTables, runSql } from '../core/api.js';
import { buildTypeExpr, columnSql, parseCsv, qi, sqlLit, strLit, toCsv, toMarkdown, toSqlInserts, toSqlUpdates } from '../core/sql-utils.js';
import { goTab, renderMain } from '../core/nav.js';
import { dataTable, showResults } from '../components/data-table.js';
import { copyRow, editRow, insertRowTable } from '../components/row-editor.js';
import { exportPanel } from '../components/export-panel.js';
import { layout } from '../components/columns.js';

function editColumn(c, allCols, T, colls, done) {
  const isOnUpd = /on update current_timestamp/i.test(c.extra);
  const dfltIsNull = c.dflt === null || (c.nullable && /^NULL$/i.test(String(c.dflt)));
  const initDefMode = dfltIsNull
    ? 'NULL'
    : /current_timestamp/i.test(String(c.dflt))
      ? 'CURRENT_TIMESTAMP'
      : c.dflt != null
        ? 'USER'
        : 'NONE';

  const f = {
    name: el('input', { value: c.name }),
    type: el('input', { value: c.type.replace(/\s+(unsigned|zerofill)/gi, ''), list: 'types-list' }),
    attr: el(
      'select',
      {
        value: /unsigned zerofill/i.test(c.type)
          ? 'UNSIGNED ZEROFILL'
          : /unsigned/i.test(c.type)
            ? 'UNSIGNED'
            : /zerofill/i.test(c.type)
              ? 'ZEROFILL'
              : '',
      },
      [['', '—'], ['UNSIGNED', 'UNSIGNED'], ['ZEROFILL', 'ZEROFILL'], ['UNSIGNED ZEROFILL', 'UNSIGNED ZEROFILL']]
        .map(([v, l]) => el('option', { value: v }, l))
    ),
    collation: el(
      'select',
      { value: c.collation || '' },
      el('option', { value: '' }, '— Default —'),
      colls.map((x) => el('option', { value: x }, x))
    ),
    nullable: el('input', { type: 'checkbox', checked: c.nullable }),
    ai: el('input', { type: 'checkbox', checked: /auto_increment/i.test(c.extra) }),
    onUpdate: el('input', { type: 'checkbox', checked: isOnUpd }),
    defMode: el(
      'select',
      { value: initDefMode },
      [['NONE', 'None'], ['USER', 'Custom'], ['NULL', 'NULL'], ['CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP']]
        .map(([v, l]) => el('option', { value: v }, l))
    ),
    def: el('input', { value: c.dflt ?? '', placeholder: "e.g. 0, 'abc'", disabled: initDefMode !== 'USER' }),
    comment: el('input', { value: c.comment || '' }),
    pos: el(
      'select',
      { value: '' },
      el('option', { value: '' }, '— Keep —'),
      el('option', { value: '\0first' }, 'FIRST'),
      allCols.filter((x) => x.name !== c.name).map((x) => el('option', { value: x.name }, `AFTER ${x.name}`))
    ),
  };
  f.defMode.addEventListener('change', () => { f.def.disabled = f.defMode.value !== 'USER'; });

  const generated = /generated/i.test(c.extra);
  const body = el('div', { class: 'form' },
    el('datalist', { id: 'types-list' }, ['INT', 'BIGINT', 'TINYINT(1)', 'VARCHAR(255)', 'TEXT', 'LONGTEXT', 'DECIMAL(10,2)', 'DATETIME', 'TIMESTAMP', 'JSON', 'BLOB'].map((tp) => el('option', { value: tp }))),
    el('div', { class: 'field' }, el('label', {}, 'Name'), f.name),
    el('div', { class: 'field-row' }, el('div', { class: 'field', style: 'flex:1;' }, el('label', {}, 'Type'), f.type), el('div', { class: 'field' }, el('label', {}, 'Attr'), f.attr)),
    el('div', { class: 'field-row' }, el('div', { class: 'field' }, el('label', {}, 'Default Mode'), f.defMode), el('div', { class: 'field', style: 'flex:1;' }, el('label', {}, 'Default'), f.def)),
    el('div', { class: 'field-row' }, el('div', { class: 'field', style: 'flex:1;' }, el('label', {}, 'Collation'), f.collation), el('div', { class: 'field', style: 'flex:1;' }, el('label', {}, 'Position'), f.pos)),
    el('div', { class: 'field' }, el('label', {}, 'Comment'), f.comment),
    el('div', { class: 'bar' }, el('label', {}, f.nullable, ' NULL'), el('label', {}, f.ai, ' AUTO_INCREMENT'), el('label', {}, f.onUpdate, ' ON UPDATE CURRENT_TIMESTAMP')),
    generated ? el('p', { class: 'error' }, 'Generated column: edit via SQL') : null);

  const dlg = dialog(`${t('edit')} ${c.name}`, body, generated ? [] : [el('button', {
    class: 'primary',
    onclick: () => guard(async () => {
      const newName = f.name.value.trim();
      if (!newName) throw new Error('Column name required');
      const posClause = f.pos.value === '\0first' ? ' FIRST' : f.pos.value ? ` AFTER ${qi(f.pos.value)}` : '';
      const defClause = columnSql({
        type: f.type.value,
        attr: f.attr.value,
        collation: f.collation.value,
        nullable: f.nullable.checked,
        ai: f.ai.checked,
        onUpdate: f.onUpdate.checked,
        defMode: f.defMode.value,
        def: f.def.value,
        comment: f.comment.value,
      }, c);
      await runSql(`ALTER TABLE ${T} CHANGE ${qi(c.name)} ${qi(newName)} ${defClause}${posClause}`);
      dlg.close();
      toast('Saved');
      done();
    }),
  }, t('save'))], true);
}

export const tableViews = {
  async browse(box) {
    const b = S.browse;
    const db = S.db, table = S.table;
    const st = await api(`structure?db=${enc(S.db)}&table=${enc(S.table)}`);
    if (!box.isConnected || S.db !== db || S.table !== table) return;
    const fkMap = Object.fromEntries((st.foreignKeys || []).map((f) => [f.col, f]));
    const names = new Set(st.columns.map(c=>c.name));
    if (!names.has(b.sort)) b.sort=null;
    b.filters=b.filters.filter(f=>names.has(f.col));

    const buildWhere = () => {
      const parts = [];
      if (b.q.trim()) {
        const ors = st.columns.map((c) => `CAST(${qi(c.name)} AS CHAR) LIKE ${strLit('%' + b.q.trim() + '%')}`);
        if (ors.length) parts.push(`(${ors.join(' OR ')})`);
      }
      for (const f of b.filters) {
        if (!f.col || !FILTER_OPS.includes(f.op)) continue;
        const col = qi(f.col);
        if (f.op === 'IS NULL' || f.op === 'IS NOT NULL') parts.push(`${col} ${f.op}`);
        else if (f.op === 'LIKE %...%') parts.push(`${col} LIKE ${strLit('%' + f.val + '%')}`);
        else if (f.op === 'IN (...)') {
          const vals = f.val.split(',').map((x) => x.trim()).filter((x) => x !== '');
          parts.push(vals.length ? `${col} IN (${vals.map(strLit).join(', ')})` : '1=0');
        } else {
          const isNum = /^-?\d+(\.\d+)?$/.test(f.val) && !/^(LIKE|NOT LIKE|REGEXP)$/i.test(f.op);
          parts.push(`${col} ${f.op} ${isNum ? f.val : strLit(f.val)}`);
        }
      }
      return parts.length ? 'WHERE ' + parts.join(' AND ') : '';
    };

    let data;
    if (b.filters.length) {
      const where = buildWhere();
      const order = b.sort ? `ORDER BY ${qi(b.sort)} ${b.dir.toUpperCase()}` : '';
      const off = (Math.max(1, b.page) - 1) * b.limit;
      const [cntRes, rowRes] = await Promise.all([
        runSql(`SELECT COUNT(*) FROM ${qi(S.table)} ${where}`),
        runSql(`SELECT * FROM ${qi(S.table)} ${where} ${order} LIMIT ${b.limit} OFFSET ${off}`),
      ]);
      const priCols = st.columns.filter((c) => c.key === 'PRI').map((c) => c.name);
      const rowKeyCols = priCols.length
        ? priCols
        : st.columns.filter((c) => !/blob|binary|json|geometry|point|polygon|linestring/i.test(c.dataType)).map((c) => c.name);
      data = {
        columns: rowRes.results[0]?.columns || st.columns.map((c) => c.name),
        rows: rowRes.results[0]?.rows || [],
        total: Number(cntRes.results[0]?.rows?.[0]?.[0] || 0),
        keyCols: rowKeyCols,
        editable: currentTable()?.type !== 'view' && rowKeyCols.length > 0,
      };
    } else {
      const qs = new URLSearchParams({ db: S.db, table: S.table, page: b.page, limit: b.limit, q: b.q });
      if (b.sort) { qs.set('sort', b.sort); qs.set('dir', b.dir); }
      data = await api('browse?' + qs);
    }

    if (!box.isConnected || S.db !== db || S.table !== table) return;
    const pages = Math.max(1, Math.ceil(data.total / b.limit));
    if (b.page > pages) {
      b.page = pages;
      box.replaceChildren();
      return tableViews.browse(box);
    }

    const reload = () => { box.replaceChildren(); guard(() => tableViews.browse(box)); };
    const from = data.total ? (b.page - 1) * b.limit + 1 : 0;
    const to = Math.min(data.total, b.page * b.limit);
    const keyOf = (i) => Object.fromEntries(data.keyCols.map((c) => [c, data.rows[i][data.columns.indexOf(c)]]));
    const columns = layout(b, db, table, data.columns);
    const visCols = columns.visible();
    const visIdxs = visCols.map((c) => data.columns.indexOf(c));
    const visRows = data.rows.map((r) => visIdxs.map((idx) => r[idx]));

    const onCellDblClick = data.editable ? (i, col, td) => {
      const colIdx = data.columns.indexOf(col);
      const orig = data.rows[i][colIdx];
      const colMeta = st.columns.find((c) => c.name === col);
      if (orig !== null && typeof orig === 'object' && orig.blob != null) {
        editRow(st.columns, data.rows[i], keyOf(i), reload, fkMap);
        return;
      }
      const inp = el('input', { value: orig === null ? '' : String(orig), style: 'width:100%;min-width:120px;' });
      const nul = colMeta?.nullable ? el('input', { type: 'checkbox', checked: orig === null }) : null;
      if (nul) nul.addEventListener('change', () => { inp.disabled = nul.checked; });
      if (orig === null) inp.disabled = true;
      const save = () => guard(async () => {
        const nextVal = nul?.checked ? null : inp.value;
        if (nextVal === orig || (orig !== null && nextVal === String(orig))) { reload(); return; }
        await api('row/update', { db: S.db, table: S.table, key: keyOf(i), values: { [col]: nextVal } });
        data.rows[i][colIdx] = nextVal;
        toast('Updated');
        reload();
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') reload(); });
      td.replaceChildren(el('div', { style: 'display:flex;gap:4px;align-items:center;' },
        inp,
        nul ? el('label', { style: 'font-size:0.6875rem;' }, nul, 'NULL') : null,
        el('button', { class: 'sm primary', onclick: save }, '✓'),
        el('button', { class: 'sm', onclick: reload }, '✕')));
      inp.focus();
      inp.select();
    } : null;

    const sel = new Set();
    const chosen = () => [...sel].sort((x, y) => x - y);
    const count = el('span', { class: 'muted' }, '');
    const bulkBtns = [];
    const updateBulk = () => {
      count.textContent = sel.size ? `${sel.size} selected` : '';
      bulkBtns.forEach((x) => { x.disabled = !sel.size; });
    };
    const exportSel = (kind) => {
      const rows = chosen().map((i) => data.rows[i]);
      if (kind === 'csv') downloadText(`${S.table}_sel.csv`, toCsv(data.columns, rows), 'text/csv');
      else if (kind === 'json') downloadText(`${S.table}_sel.json`, JSON.stringify(rows.map((r) => Object.fromEntries(data.columns.map((c, idx) => [c, typeof r[idx] === 'object' && r[idx] ? '[BLOB]' : r[idx]]))), null, 2), 'application/json');
      else if (kind === 'md') downloadText(`${S.table}_sel.md`, toMarkdown(data.columns, rows), 'text/markdown');
      else if (kind === 'upd') downloadText(`${S.table}_sel_upd.sql`, toSqlUpdates(S.table, data.columns, rows, data.keyCols), 'text/plain');
      else downloadText(`${S.table}_sel.sql`, toSqlInserts(S.table, data.columns, rows), 'text/plain');
    };
    const mk = (label, fn, cls) => {
      const x = el('button', { class: cls || 'sm', disabled: true, onclick: fn }, label);
      bulkBtns.push(x);
      return x;
    };

    const bulkBar = data.editable && data.rows.length ? el('div', { class: 'bar' },
      mk(t('delete'), () => guard(async () => {
        if (!confirm(`Delete ${sel.size} row(s)?`)) return;
        const r = await api('row/delete-many', { db: S.db, table: S.table, keys: chosen().map(keyOf) });
        toast(`Deleted ${r.changes}`);
        await reloadTables();
        reload();
      }), 'link danger'),
      mk('CSV', () => exportSel('csv'), 'link'),
      mk('JSON', () => exportSel('json'), 'link'),
      mk('SQL', () => exportSel('sql'), 'link'),
      mk('UPDATE', () => exportSel('upd'), 'link'),
      mk('MD', () => exportSel('md'), 'link'),
      count) : null;

    const filterDrawer = b.showFilter ? el('div', { class: 'drawer' },
      el('div', { class: 'bar', style: 'margin-top:0;' }, el('strong', {}, 'Filter'),
        el('button', { class: 'sm', onclick: () => { b.filters.push({ col: data.columns[0], op: 'LIKE %...%', val: '' }); reload(); } }, '+ Condition'),
        b.filters.length ? el('button', { class: 'link danger', onclick: () => { b.filters = []; b.page = 1; reload(); } }, t('clear')) : null),
      b.filters.map((f, i) => el('div', { class: 'filter-row' },
        el('select', { value: f.col, onchange: (e) => { f.col = e.target.value; } }, data.columns.map((c) => el('option', { value: c }, c))),
        el('select', { value: f.op, onchange: (e) => { f.op = e.target.value; } }, FILTER_OPS.map((o) => el('option', { value: o }, o))),
        el('input', { value: f.val, placeholder: 'Value', onkeydown: (e) => { if (e.key === 'Enter') { b.page = 1; reload(); } }, oninput: (e) => { f.val = e.target.value; } }),
        el('button', { class: 'link danger', onclick: () => { b.filters.splice(i, 1); b.page = 1; reload(); } }, t('delete')))),
      b.filters.length ? el('button', { class: 'primary sm', onclick: () => { b.page = 1; reload(); } }, t('search')) : null) : null;

    const openColPicker = () => {
      const cbs = data.columns.map((c) => ({ c, cb: el('input', { type: 'checkbox', checked: !b.hiddenCols.includes(c) }) }));
      const dlg = dialog(t('cols_hdr'), el('div', { class: 'privs' }, cbs.map((x) => el('label', {}, x.cb, ' ', x.c))), [
        el('button', {
          class: 'primary',
          onclick: () => {
            if (!cbs.some(x => x.cb.checked)) return toast(document.documentElement.lang==='th'?'เลือกอย่างน้อย 1 คอลัมน์':'Select at least one column',true);
            b.hiddenCols = cbs.filter(x => !x.cb.checked).map(x => x.c);
            columns.save(); dlg.close(); reload();
          },
        }, t('save')),
      ]);
    };

    put(box,
      el('div', { class: 'bar' },
        el('input', {
          type: 'search',
          value: b.q,
          placeholder: 'Search…',
          oninput: (e) => { b.q = e.target.value; },
          onkeydown: (e) => { if (e.key === 'Enter') { b.q = e.target.value; b.page = 1; reload(); } },
        }),
        el('button', {
          class: 'sm' + (b.showFilter || b.filters.length ? ' accent' : ''),
          onclick: () => {
            b.showFilter = !b.showFilter;
            if (b.showFilter && !b.filters.length) b.filters.push({ col: data.columns[0], op: 'LIKE %...%', val: '' });
            reload();
          },
        }, `Filter${b.filters.length ? ` (${b.filters.length})` : ''}`),
        el('button', { class: 'sm', onclick: openColPicker }, `${t('cols_hdr')} (${visCols.length}/${data.columns.length})`),
        el('select', { value: String(b.limit), onchange: (e) => { b.limit = +e.target.value; b.page = 1; reload(); } }, [10, 25, 50, 100, 250, 500].map((n) => el('option', { value: String(n) }, `${n}/page`))),
        el('span', { class: 'muted grow' }, `${from}–${to} / ${fmtNum(data.total)}`),
        el('button', { class: 'sm', disabled: b.page <= 1, onclick: () => { b.page--; reload(); } }, '‹'),
        el('span', {}, `${b.page}/${pages}`),
        el('button', { class: 'sm', disabled: b.page >= pages, onclick: () => { b.page++; reload(); } }, '›')),
      filterDrawer,
      bulkBar,
      visRows.length ? dataTable(visCols, visRows, {
        sheet: true,
        decorate: grid => {
          columns.decorate(grid, visCols, reload);
          grid.addEventListener('scroll', () => { b.scroll = [grid.scrollLeft, grid.scrollTop]; });
          if (b.scroll) requestAnimationFrame(() => { if (grid.isConnected) grid.scrollTo(...b.scroll); });
        },
        sort: { col: b.sort, dir: b.dir },
        onSort: (c) => { b.dir = b.sort === c && b.dir === 'asc' ? 'desc' : 'asc'; b.sort = c; reload(); },
        select: data.editable ? { has: (i) => sel.has(i), toggle: (i, on) => { if (on) sel.add(i); else sel.delete(i); updateBulk(); } } : null,
        blobLink: data.editable ? (i, col) => blobUrlFor(keyOf(i))(col) : null,
        onCellDblClick,
        fkMap,
        rowActions: data.editable ? (i) => [
          el('button', { class: 'link', onclick: () => editRow(st.columns, data.rows[i], keyOf(i), reload, fkMap) }, t('edit')),
          el('button', { class: 'link', onclick: () => copyRow(st.columns, data.rows[i], () => { reloadTables(); reload(); }, fkMap) }, t('copy')),
          el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm('Delete row?')) return; await api('row/delete', { db: S.db, table: S.table, key: keyOf(i) }); toast('Deleted'); await reloadTables(); reload(); }) }, t('delete')),
        ] : null,
      }) : el('p', { class: 'muted' }, b.q || b.filters.length ? t('no_match') : t('no_data')),
      data.editable ? el('p', { class: 'muted', style: 'margin-top:6px;' }, t('browse_tip')) : null);
  },

  async structure(box) {
    const [st, colls, trgRes] = await Promise.all([
      api(`structure?db=${enc(S.db)}&table=${enc(S.table)}`),
      api('collations').catch(() => ['utf8mb4_unicode_ci']),
      runSql(`SELECT TRIGGER_NAME, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ${strLit(S.db)} AND EVENT_OBJECT_TABLE = ${strLit(S.table)}`).catch(() => ({ results: [{ rows: [] }] })),
    ]);
    const triggers = trgRes.results[0]?.rows || [];
    const isView = st.type === 'view';
    const refresh = async () => { await reloadTables(); box.replaceChildren(); await tableViews.structure(box); };
    const T = qi(S.table);
    const fkColsSet = new Set((st.foreignKeys || []).map((f) => f.col));
    const selCols = new Set(), colBoxes = [], multiActs = [];
    const updateColSel = () => multiActs.forEach((b) => { b.disabled = !selCols.size; });

    const moveCol = (idx, dir) => guard(async () => {
      const c = st.columns[idx], targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= st.columns.length) return;
      const posClause = targetIdx === 0 ? ' FIRST' : ` AFTER ${qi(st.columns[dir < 0 ? targetIdx - 1 : targetIdx].name)}`;
      const dfltIsNull = c.dflt === null || (c.nullable && /^NULL$/i.test(String(c.dflt)));
      const defMode = dfltIsNull ? 'NULL' : /current_timestamp/i.test(String(c.dflt)) ? 'CURRENT_TIMESTAMP' : c.dflt != null ? 'USER' : 'NONE';
      const defClause = columnSql({
        type: c.type,
        attr: '',
        collation: c.collation || '',
        nullable: c.nullable,
        ai: /auto_increment/i.test(c.extra),
        onUpdate: /on update current_timestamp/i.test(c.extra),
        defMode,
        def: c.dflt ?? '',
        comment: c.comment || '',
      }, c);
      await runSql(`ALTER TABLE ${T} MODIFY COLUMN ${qi(c.name)} ${defClause}${posClause}`);
      toast('Moved');
      await refresh();
    });

    const addIndexFromSelected = (kind) => guard(async () => {
      const cols = [...selCols];
      if (!cols.length) return;
      const clause = kind === 'PRIMARY'
        ? `ADD PRIMARY KEY (${cols.map(qi).join(', ')})`
        : `ADD ${kind === 'INDEX' ? '' : kind + ' '}INDEX (${cols.map(qi).join(', ')})`;
      await runSql(`ALTER TABLE ${T} ${clause}`);
      toast('Index added');
      await refresh();
    });

    const dropSelectedCols = () => guard(async () => {
      const cols = [...selCols];
      if (!cols.length || !confirm(`Drop ${cols.length} column(s)?`)) return;
      await runSql(`ALTER TABLE ${T} ${cols.map((c) => `DROP COLUMN ${qi(c)}`).join(', ')}`);
      toast('Dropped');
      await refresh();
    });

    const mkColBtn = (lbl, fn, cls = 'sm') => {
      const b = el('button', { class: cls, disabled: true, onclick: fn }, lbl);
      multiActs.push(b);
      return b;
    };

    const newName = el('input', { placeholder: 'New column' });
    const newType = el('select', {}, TYPES.map((tp) => el('option', { value: tp }, tp)));
    const newLen = el('input', { placeholder: 'Len', style: 'width:105px;' });
    newType.addEventListener('change', () => { newLen.value = LENGTH_DEFAULTS[newType.value] || ''; });
    const newNN = el('input', { type: 'checkbox' });
    const newDef = el('input', { placeholder: 'Default' });
    const after = el('select', {}, el('option', { value: '' }, 'End'), el('option', { value: '\0first' }, 'FIRST'), st.columns.map((c) => el('option', { value: c.name }, 'AFTER ' + c.name)));

    const ixName = el('input', { placeholder: 'Index name' });
    const ixCols = el('input', { placeholder: 'col1, col2' });
    const ixKind = el('select', {}, [['INDEX', 'INDEX'], ['UNIQUE', 'UNIQUE'], ['FULLTEXT', 'FULLTEXT'], ['SPATIAL', 'SPATIAL'], ['PRIMARY', 'PRIMARY KEY']].map(([v, l]) => el('option', { value: v }, l)));

    const fkName = el('input', { placeholder: 'FK name' });
    const fkCols = el('select', { multiple: true, size: 4 }, st.columns.map((c) => el('option', { value: c.name }, c.name)));
    const fkRef = el('select', {}, S.tables.filter((tb) => tb.type === 'table').map((tb) => el('option', { value: tb.name }, tb.name)));
    const fkRefCols = el('select', { multiple: true, size: 4 });
    const fkDel = el('select', {}, ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'].map((x) => el('option', { value: x }, 'ON DELETE ' + x)));
    const fkUpd = el('select', {}, ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'].map((x) => el('option', { value: x }, 'ON UPDATE ' + x)));
    const loadRefCols = () => guard(async () => {
      if (!fkRef.value) return fkRefCols.replaceChildren();
      const r = await api(`structure?db=${enc(S.db)}&table=${enc(fkRef.value)}`);
      fkRefCols.replaceChildren(...r.columns.map((c) => el('option', { value: c.name }, c.name)));
    });
    fkRef.addEventListener('change', loadRefCols);
    if (!isView) loadRefCols();
    const picked = (sel) => [...sel.selectedOptions].map((o) => o.value);
    const m = st.meta || {};

    put(box,
      el('h2', {}, `${t('cols_hdr')} (${st.engine || 'VIEW'})`),
      !isView ? el('p', { class: 'muted', style: 'margin-bottom:8px;' }, `Collation: ${m.collation || '-'} · AUTO_INCREMENT: ${m.autoInc ?? '-'}`) : null,
      el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {},
          !isView ? el('th', { class: 'act' }, el('input', { type: 'checkbox', onchange: (e) => { colBoxes.forEach((b) => { b.cb.checked = e.target.checked; if (e.target.checked) selCols.add(b.name); else selCols.delete(b.name); }); updateColSel(); } })) : null,
          ['#', 'Name', 'Type', 'Null', 'Default', 'Key', 'Collation', t('col_act')].map((x) => el('th', {}, x)))),
        el('tbody', {}, st.columns.map((c, i) => {
          const cb = !isView ? el('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) selCols.add(c.name); else selCols.delete(c.name); updateColSel(); } }) : null;
          if (cb) colBoxes.push({ name: c.name, cb });
          const keyBadges = [
            c.key === 'PRI' ? el('span', { class: 'badge pri' }, 'PK') : null,
            c.key === 'UNI' ? el('span', { class: 'badge uni' }, 'UNI') : null,
            c.key === 'MUL' ? el('span', { class: 'badge' }, 'IDX') : null,
            fkColsSet.has(c.name) ? el('span', { class: 'badge fk' }, 'FK') : null,
            /auto_increment/i.test(c.extra) ? el('span', { class: 'badge ai' }, 'AI') : null,
          ];
          return el('tr', {}, cb ? el('td', { class: 'act' }, cb) : null, el('td', {}, i + 1),
            el('td', {}, el('strong', {}, c.name)), el('td', {}, c.type), el('td', {}, c.nullable ? 'YES' : 'NO'),
            el('td', {}, c.dflt ?? (c.nullable ? el('span', { class: 'null' }, 'NULL') : '')),
            el('td', {}, el('div', { style: 'display:flex;gap:4px;' }, keyBadges)), el('td', {}, c.collation || ''),
            el('td', { class: 'act' },
              isView ? null : [
                i > 0 ? el('button', { class: 'link', onclick: () => moveCol(i, -1) }, '↑') : null,
                i < st.columns.length - 1 ? el('button', { class: 'link', onclick: () => moveCol(i, 1) }, '↓') : null,
                el('button', { class: 'link', onclick: () => editColumn(c, st.columns, T, colls, refresh) }, t('edit')),
                el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop '${c.name}'?`)) return; await runSql(`ALTER TABLE ${T} DROP COLUMN ${qi(c.name)}`); toast('Dropped'); await refresh(); }) }, t('delete')),
              ]));
        })))),
      !isView ? el('div', { class: 'bar' }, mkColBtn('PRIMARY', () => addIndexFromSelected('PRIMARY')), mkColBtn('UNIQUE', () => addIndexFromSelected('UNIQUE')), mkColBtn('INDEX', () => addIndexFromSelected('INDEX')), mkColBtn('FULLTEXT', () => addIndexFromSelected('FULLTEXT')), mkColBtn(t('delete'), dropSelectedCols, 'link danger')) : null,
      isView ? null : [
        el('h2', {}, 'Add Column'),
        el('div', { class: 'bar' }, newName, newType, newLen, el('label', {}, newNN, ' NOT NULL'), newDef, after, el('button', {
          class: 'primary',
          onclick: () => guard(async () => {
            if (!newName.value.trim()) throw new Error('Column name required');
            let sql = `ALTER TABLE ${T} ADD COLUMN ${qi(newName.value.trim())} ${buildTypeExpr(newType.value, newLen.value, '')}${newNN.checked ? ' NOT NULL' : ''}`;
            if (newDef.value !== '') sql += ' DEFAULT ' + sqlLit(newDef.value);
            if (after.value === '\0first') sql += ' FIRST';
            else if (after.value) sql += ` AFTER ${qi(after.value)}`;
            await runSql(sql);
            toast('Added');
            await refresh();
          }),
        }, '+ Add')),
        el('h2', {}, 'Indexes'),
        st.indexes.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ['Name', 'Columns', 'Unique', 'Type', t('col_act')].map((x) => el('th', {}, x)))),
          el('tbody', {}, st.indexes.map((x) => el('tr', {}, el('td', {}, el('strong', {}, x.name)), el('td', {}, x.columns.join(', ')), el('td', {}, x.unique ? 'YES' : ''), el('td', {}, x.type),
            el('td', { class: 'act' }, el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop index '${x.name}'?`)) return; await runSql(x.name === 'PRIMARY' ? `ALTER TABLE ${T} DROP PRIMARY KEY` : `ALTER TABLE ${T} DROP INDEX ${qi(x.name)}`); await refresh(); }) }, t('delete')))))))) : el('p', { class: 'muted' }, t('side_none')),
        el('div', { class: 'bar' }, ixKind, ixName, ixCols, el('button', {
          onclick: () => guard(async () => {
            const cols = ixCols.value.split(',').map((x) => x.trim()).filter(Boolean);
            if (!cols.length) throw new Error('Columns required');
            const clause = ixKind.value === 'PRIMARY' ? `ADD PRIMARY KEY (${cols.map(qi).join(', ')})` : `ADD ${ixKind.value === 'INDEX' ? '' : ixKind.value + ' '}INDEX ${ixName.value.trim() ? qi(ixName.value.trim()) : ''} (${cols.map(qi).join(', ')})`;
            await runSql(`ALTER TABLE ${T} ${clause}`);
            await refresh();
          }),
        }, '+ Index')),
        el('h2', {}, 'Foreign Keys'),
        st.foreignKeys.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ['Name', 'Column', 'Ref', 'ON DELETE', 'ON UPDATE', t('col_act')].map((x) => el('th', {}, x)))),
          el('tbody', {}, st.foreignKeys.map((f) => el('tr', {}, el('td', {}, f.name), el('td', {}, f.col), el('td', {}, `${f.refTable}.${f.refCol}`), el('td', {}, f.onDelete), el('td', {}, f.onUpdate),
            el('td', { class: 'act' }, el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop FK '${f.name}'?`)) return; await runSql(`ALTER TABLE ${T} DROP FOREIGN KEY ${qi(f.name)}`); await refresh(); }) }, t('delete')))))))) : el('p', { class: 'muted' }, t('side_none')),
        el('div', { class: 'bar fk' }, fkName, fkCols, fkRef, fkRefCols, fkDel, fkUpd, el('button', {
          onclick: () => guard(async () => {
            const a = picked(fkCols), r = picked(fkRefCols);
            if (!a.length || a.length !== r.length) throw new Error('Select matching columns');
            await runSql(`ALTER TABLE ${T} ADD ${fkName.value.trim() ? 'CONSTRAINT ' + qi(fkName.value.trim()) + ' ' : ''}FOREIGN KEY (${a.map(qi).join(', ')}) REFERENCES ${qi(fkRef.value)} (${r.map(qi).join(', ')}) ON DELETE ${fkDel.value} ON UPDATE ${fkUpd.value}`);
            await refresh();
          }),
        }, '+ FK')),
        triggers.length ? [el('h2', {}, `Triggers (${triggers.length})`), dataTable(['Trigger', 'Timing', 'Event', 'Statement'], triggers)] : null,
      ],
      el('h2', {}, 'SHOW CREATE'), el('pre', { class: 'code' }, st.sql));
  },

  async ops(box) {
    const st = await api(`structure?db=${enc(S.db)}&table=${enc(S.table)}`);
    const isView = st.type === 'view';
    const T = qi(S.table);
    const m = st.meta || {};
    const result = el('div', {});
    const run = (sql, msg, after) => guard(async () => { await runSql(sql); toast(msg); await reloadTables(); if (after) after(); else renderMain(); });
    const colls = await api('collations').catch(() => ['utf8mb4_unicode_ci']);
    const newName = el('input', { value: S.table });
    const engine = el('select', { value: st.engine }, ['InnoDB', 'Aria', 'MyISAM', 'MEMORY'].map((e) => el('option', { value: e }, e)));
    const coll = el('select', { value: m.collation }, colls.map((c) => el('option', { value: c }, c)));
    const ai = el('input', { type: 'number', min: 1, value: m.autoInc ?? '' });
    const comment = el('input', { value: m.comment || '' });
    const dests = S.dbs.filter((d) => !d.system);
    const copyDb = el('select', { value: S.db }, dests.map((d) => el('option', { value: d.name }, d.name)));
    const copyName = el('input', { value: S.table + '_copy' });
    const copyData = el('input', { type: 'checkbox', checked: true });
    const maint = (kind) => el('button', { onclick: () => guard(async () => { showResults(result, await runSql(`${kind} TABLE ${T}`), kind.toLowerCase()); }) }, kind);

    put(box,
      el('h2', {}, 'Table Options'),
      el('div', { class: 'bar' }, newName, el('button', { onclick: () => run(`RENAME TABLE ${T} TO ${qi(newName.value.trim())}`, 'Renamed', () => go(S.db, newName.value.trim())) }, 'Rename')),
      isView ? null : [
        el('div', { class: 'bar' }, engine, el('button', { onclick: () => run(`ALTER TABLE ${T} ENGINE=${engine.value}`, 'Updated') }, 'Engine')),
        el('div', { class: 'bar' }, coll, el('button', { onclick: () => run(`ALTER TABLE ${T} CONVERT TO CHARACTER SET ${coll.value.split('_')[0]} COLLATE ${coll.value}`, 'Converted') }, 'Collation')),
        el('div', { class: 'bar' }, ai, el('button', { onclick: () => run(`ALTER TABLE ${T} AUTO_INCREMENT=${Math.max(1, parseInt(ai.value, 10) || 1)}`, 'Updated') }, 'AUTO_INCREMENT')),
        el('div', { class: 'bar' }, comment, el('button', { onclick: () => run(`ALTER TABLE ${T} COMMENT=${strLit(comment.value)}`, 'Saved') }, 'Comment')),
        el('h2', {}, 'Copy Table'),
        el('div', { class: 'bar' }, copyDb, copyName, el('label', {}, copyData, ' With data'), el('button', {
          onclick: () => guard(async () => {
            const dst = `${qi(copyDb.value)}.${qi(copyName.value.trim())}`;
            await runSql(`CREATE TABLE ${dst} LIKE ${qi(S.db)}.${T};${copyData.checked ? ` INSERT INTO ${dst} SELECT * FROM ${qi(S.db)}.${T};` : ''}`, '');
            toast('Copied');
            await loadDbs();
            await reloadTables();
          }),
        }, t('copy'))),
        el('h2', {}, 'Maintenance'),
        el('div', { class: 'bar' }, maint('ANALYZE'), maint('OPTIMIZE'), maint('CHECK'), maint('REPAIR')),
        result,
        el('h2', {}, 'Truncate'),
        el('div', { class: 'bar' }, el('button', { onclick: () => guard(async () => { if (!confirm(`Truncate '${S.table}'?`)) return; await api('table/empty', { db: S.db, table: S.table }); toast('Truncated'); await reloadTables(); }) }, 'TRUNCATE')),
      ],
      el('h2', {}, 'Drop'),
      el('div', { class: 'bar' }, el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop '${S.table}'?`)) return; await api('table/drop', { db: S.db, table: S.table }); toast('Dropped'); await reloadTables(); go(S.db); }) }, `Drop '${S.table}'`)));
  },

  async insert(box) {
    const db=S.db, table=S.table; let saving=false;
    const st = await api(`structure?db=${enc(S.db)}&table=${enc(S.table)}`);
    if(!box.isConnected || S.db!==db || S.table!==table)return;
    const fkMap = Object.fromEntries((st.foreignKeys || []).map((f) => [f.col, f]));
    const ignoreDupCb = el('input', { type: 'checkbox' });
    const cardsWrap = el('div', { class: 'insert-cards' });
    const summarySpan = el('span', { class: 'muted' });
    const baseCounts = [1, 2, 3, 5, 10];
    const countSel = el('select', { value: '2', 'aria-label': t('ins_rows_lbl') },
      baseCounts.map((x) => el('option', { value: String(x) }, String(x))));

    let cards = [];

    const syncCountSel = () => {
      const n = cards.length;
      const opts = [...new Set([...baseCounts, n])].sort((a, b) => a - b);
      countSel.replaceChildren(...opts.map((x) => el('option', { value: String(x) }, String(x))));
      countSel.value = String(n);
    };

    const updateSummary = () => {
      const active = cards.filter((c) => !c.ignored).length;
      summarySpan.textContent = t('ins_summary', active, cards.length);
    };

    const buildCardSql = async (card) => {
      const pairs = await card.form.buildSqlExprs(true);
      const ign = ignoreDupCb.checked ? 'IGNORE ' : '';
      if (!pairs.length) return `INSERT ${ign}INTO ${qi(table)} () VALUES ();`;
      return `INSERT ${ign}INTO ${qi(table)} (${pairs.map(([c]) => qi(c)).join(', ')}) VALUES (${pairs.map(([, v]) => v).join(', ')});`;
    };

    const insertCardList = async (targetCards, stayOnInsert, singleCard = null) => {
      if(saving)return;
      if (!targetCards.length) throw new Error(t('ins_none_active'));
      saving=true;
      try {
      const ids = [];
      for (const c of targetCards) {
        if (c.form.hasFunctionsUsed() || ignoreDupCb.checked) {
          const r = await runSql(await buildCardSql(c),db);
          if (r.results[0]?.insertId && r.results[0].insertId !== '0') ids.push(r.results[0].insertId);
        } else {
          const r = await api('row/insert', { db, table, values: await c.form.collect(true) });
          if (r.insertId !== '0') ids.push(r.insertId);
        }
      }
      toast(t('ins_saved', targetCards.length, ids.join(', ')));
      if(!box.isConnected || S.db!==db || S.table!==table)return;
      await reloadTables();
      if(!box.isConnected)return;
      if (!stayOnInsert) {
        goTab(S.db, S.table, 'browse');
      } else if (singleCard) {
        singleCard.form.reset();
        singleCard.setIgnored(true);
      } else {
        box.replaceChildren();
        await tableViews.insert(box);
      }
      } finally {saving=false;}
    };

    const makeCard = (idx, startIgnored) => {
      const state = { ignored: startIgnored, form: null, node: null, setIgnored: null };
      const cardEl = el('section', { class: 'insert-card' + (startIgnored ? ' ignored' : '') });
      const statusBadge = el('span', { class: 'badge' + (startIgnored ? '' : ' uni') }, startIgnored ? t('ins_ignored') : t('ins_ready'));
      const ignoreCb = el('input', { type: 'checkbox', checked: startIgnored });
      const ignorePill = el('label', { class: 'ignore-pill' + (startIgnored ? ' active' : '') }, ignoreCb, ' ', t('ins_ignore'));

      const setIgnored = (val) => {
        state.ignored = val;
        ignoreCb.checked = val;
        cardEl.classList.toggle('ignored', val);
        ignorePill.classList.toggle('active', val);
        statusBadge.textContent = val ? t('ins_ignored') : t('ins_ready');
        statusBadge.className = 'badge' + (val ? '' : ' uni');
        updateSummary();
      };
      state.setIgnored = setIgnored;
      ignoreCb.addEventListener('change', () => setIgnored(ignoreCb.checked));

      const form = insertRowTable(st.columns, null, true, null, {
        fkMap,
        allowFunctions: true,
        onDirty: () => { if (state.ignored) setIgnored(false); },
      });
      state.form = form;

      const removeBtn = el('button', {
        type: 'button',
        class: 'link danger',
        onclick: () => {
          if (cards.length <= 1) return;
          cards = cards.filter((x) => x !== state);
          renderCards();
        },
      }, t('delete'));

      const head = el('div', { class: 'insert-card-head' },
        el('div', { class: 'insert-card-title' },
          el('span', { class: 'row-num' }, `${t('ins_row')} #${idx + 1}`),
          statusBadge),
        el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' },
          ignorePill,
          el('button', { type: 'button', class: 'sm', onclick: () => { form.reset(); } }, t('reset')),
          removeBtn));

      const foot = el('div', { class: 'insert-card-foot' },
        el('button', {
          type: 'button',
          class: 'primary sm',
          onclick: () => guard(() => insertCardList([state], true, state)),
        }, t('ins_go_row')));

      cardEl.append(head, form.node, foot);
      state.node = cardEl;
      state.removeBtn = removeBtn;
      return state;
    };

    const renderCards = () => {
      cards.forEach((c, i) => {
        const numEl = c.node.querySelector('.row-num');
        if (numEl) numEl.textContent = `${t('ins_row')} #${i + 1}`;
        if (c.removeBtn) c.removeBtn.hidden = cards.length <= 1;
      });
      cardsWrap.replaceChildren(...cards.map((c) => c.node));
      syncCountSel();
      updateSummary();
    };

    const resetCount = (n) => {
      cards = Array.from({ length: n }, (_, i) => makeCard(i, i > 0));
      renderCards();
    };
    countSel.addEventListener('change', () => resetCount(Number(countSel.value)));
    resetCount(2);

    const previewSql = () => guard(async () => {
      const active = cards.filter((c) => !c.ignored);
      if (!active.length) throw new Error(t('ins_none_active'));
      const sqls = await Promise.all(active.map(buildCardSql));
      dialog(t('ins_preview_sql'), el('pre', { class: 'code' }, sqls.join('\n')), [
        el('button', { onclick: () => { navigator.clipboard?.writeText(sqls.join('\n')); toast('Copied'); } }, t('copy')),
      ], true);
    });

    put(box,
      el('div', { class: 'insert-toolbar' },
        el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;' },
          el('label', { style: 'display:flex;gap:6px;align-items:center;font-weight:700;' }, t('ins_rows_lbl'), ' ', countSel),
          el('button', {
            type: 'button',
            class: 'sm',
            onclick: () => { cards.push(makeCard(cards.length, false)); renderCards(); },
          }, t('ins_add_row')),
          el('label', { style: 'display:flex;gap:6px;align-items:center;' }, ignoreDupCb, ' ', t('ins_ignore_dup'))),
        el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' },
          summarySpan,
          el('button', { type: 'button', class: 'sm', onclick: previewSql }, t('ins_preview_sql')),
          el('button', { type: 'button', class: 'primary sm', onclick: () => guard(() => insertCardList(cards.filter((c) => !c.ignored), true)) }, t('ins_go_all')))),
      cardsWrap,
      el('div', { class: 'insert-sticky-bar' },
        el('span', { class: 'muted', style: 'font-size:0.78125rem;' }, t('ins_hint')),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' },
          el('button', { type: 'button', class: 'primary', onclick: () => guard(() => insertCardList(cards.filter((c) => !c.ignored), true)) }, t('ins_save_next')),
          el('button', { type: 'button', onclick: () => guard(() => insertCardList(cards.filter((c) => !c.ignored), false)) }, t('ins_save_browse')))));
  },

  async import(box) {
    const db=S.db,table=S.table; let importing=false;
    const st = await api(`structure?db=${enc(S.db)}&table=${enc(S.table)}`);
    if(!box.isConnected || S.db!==db || S.table!==table)return;
    const colNames = st.columns.map((c) => c.name);
    const file = el('input', { type: 'file', accept: '.csv,.txt,.tsv,.json' });
    const delim = el('select', {}, [[',', 'comma ( , )'], [';', 'semicolon ( ; )'], ['\t', 'tab']].map(([v, l]) => el('option', { value: v }, l)));
    const hasHeader = el('input', { type: 'checkbox', checked: true });
    const emptyNull = el('input', { type: 'checkbox' });
    const upsert = el('input', { type: 'checkbox' });
    const area = el('div', {});
    const status = el('p', { class: 'muted' });
    let text = '', parsed = [], mapSel = [], isJson = false;

    const render = () => {
      if (!text) return;
      if (isJson) {
        try {
          const arr = JSON.parse(text);
          if (!Array.isArray(arr) || !arr.length) throw new Error('JSON must be array of objects');
          const keys = [...new Set(arr.flatMap((o) => Object.keys(o)))];
          parsed = [keys, ...arr.map((o) => keys.map((k) => (o[k] === undefined || o[k] === null ? '' : typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k]))))];
        } catch (e) {
          area.replaceChildren(el('p', { class: 'error' }, e.message));
          return;
        }
      } else {
        parsed = parseCsv(text, delim.value);
      }
      if (!parsed.length) {
        area.replaceChildren(el('p', { class: 'error' }, 'Empty file'));
        return;
      }
      const useHead = isJson || hasHeader.checked;
      const head = useHead ? parsed[0] : parsed[0].map((_, i) => `Col ${i + 1}`);
      const dataRows = useHead ? parsed.slice(1) : parsed;
      mapSel = head.map((h, i) => {
        const guess = colNames.find((c) => c.toLowerCase() === String(h).trim().toLowerCase()) || (!useHead ? colNames[i] : '') || '';
        return el('select', { value: guess }, el('option', { value: '' }, '— Skip —'), colNames.map((c) => el('option', { value: c }, c)));
      });
      area.replaceChildren(
        el('h2', {}, `${fmtNum(dataRows.length)} rows`),
        el('div', { class: 'scroll' }, el('table', {},
          el('thead', {}, el('tr', {}, head.map((h) => el('th', {}, h)))),
          el('tbody', {}, el('tr', {}, mapSel.map((s) => el('td', {}, s))), dataRows.slice(0, 5).map((r) => el('tr', {}, head.map((_, i) => el('td', {}, r[i] ?? '')))))))
      );
    };

    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      text = await f.text();
      isJson = f.name.toLowerCase().endsWith('.json');
      delim.disabled = isJson;
      hasHeader.disabled = isJson;
      if (!isJson) {
        if (f.name.endsWith('.tsv')) delim.value = '\t';
        else {
          const first = text.split(/\r?\n/)[0] || '';
          delim.value = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
        }
      }
      render();
    });
    delim.addEventListener('change', render);
    hasHeader.addEventListener('change', render);

    put(box,
      el('div', { class: 'bar' }, file, delim, el('label', {}, hasHeader, ' Header'), el('label', {}, emptyNull, ' Empty as NULL'), el('label', {}, upsert, ' ON DUPLICATE KEY UPDATE')),
      area,
      el('div', { class: 'bar' }, el('button', {
        class: 'primary',
        onclick: () => guard(async () => {
          if(importing)return;
          if (!text) throw new Error('Select CSV/JSON file');
          const use = mapSel.map((s, i) => [i, s.value]).filter(([, c]) => c);
          if (!use.length) throw new Error('Map at least 1 column');
          if (new Set(use.map(([, c]) => c)).size !== use.length) throw new Error('Duplicate mapped column');
          const cols = use.map(([, c]) => c);
          const useHead = isJson || hasHeader.checked;
          const dataRows = (useHead ? parsed.slice(1) : parsed).map((r) => use.map(([i]) => {
            const v = r[i] ?? '';
            return emptyNull.checked && v === '' ? null : v;
          }));
          let done = 0; const useUpsert=upsert.checked;
          importing=true;
          try {
          const batchSize = useUpsert ? 300 : 1000;
          for (let i = 0; i < dataRows.length; i += batchSize) {
            status.textContent = `${done}/${dataRows.length}…`;
            const chunk = dataRows.slice(i, i + batchSize);
            if (useUpsert) {
              const valsSql = chunk.map((r) => `(${r.map((v) => (v === null ? 'NULL' : strLit(v))).join(', ')})`).join(',\n');
              const updSql = cols.map((c) => `${qi(c)} = VALUES(${qi(c)})`).join(', ');
              await runSql(`INSERT INTO ${qi(table)} (${cols.map(qi).join(', ')}) VALUES\n${valsSql}\nON DUPLICATE KEY UPDATE ${updSql}`,db);
            } else {
              await api('row/insert-many', { db, table, columns: cols, rows: chunk });
            }
            done += chunk.length;
          }
          status.textContent = `Imported ${fmtNum(done)} rows`;
          toast(`Imported ${fmtNum(done)} rows`);
          if(box.isConnected && S.db===db)await reloadTables();
          } finally {importing=false;}
        }),
      }, 'Import'), status));
  },

  async export(box) {
    put(box, exportPanel(S.table));
  },
};
