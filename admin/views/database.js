import { S, enc, currentDb, hashFor } from '../core/state.js';
import { FILTER_OPS, LENGTH_DEFAULTS, TYPES } from '../core/constants.js';
import { t } from '../core/i18n.js';
import { el, put, svg, SVG, dialog, downloadText, fmtBytes, fmtNum, guard, toast } from '../core/dom.js';
import { api, getSchema, loadDbs, reloadTables, runSql, runSqlMulti } from '../core/api.js';
import { buildCreate, qi, strLit } from '../core/sql-utils.js';
import { goTab, renderMain, renderSide } from '../core/nav.js';
import { dataTable, showResults } from '../components/data-table.js';
import { exportPanel } from '../components/export-panel.js';

export const databaseViews = {
  async tables(box) {
    const db = S.db, list = S.tables, info = currentDb(), sel = new Set();
    let bulkBusy = false;
    const filter = el('input', { type: 'search', placeholder: 'Filter tables…' });
    const bulkCount = el('span', { class: 'muted' }, '');
    const bulkAct = el('select', {}, [
      ['', '— Batch Action —'], ['ANALYZE', 'Analyze'], ['OPTIMIZE', 'Optimize'],
      ['CHECK', 'Check'], ['REPAIR', 'Repair'], ['EMPTY', 'Truncate'], ['DROP', 'Drop'],
    ].map(([v, l]) => el('option', { value: v }, l)));

    const applyBulk = el('button', {
      class: 'primary',
      disabled: true,
      onclick: () => guard(async () => {
        const act = bulkAct.value, picked = [...sel];
        if (bulkBusy || !act || !picked.length) return;
        if ((act === 'DROP' || act === 'EMPTY') && !confirm(`${act} ${picked.length} table(s)?`)) return;
        bulkBusy=true; applyBulk.disabled=true;
        try {
        if (act === 'DROP') for (const tb of picked) await api('table/drop', { db, table: tb });
        else if (act === 'EMPTY') for (const tb of picked) await api('table/empty', { db, table: tb });
        else {
          const r = await runSql(`${act} TABLE ${picked.map(qi).join(', ')}`,db);
          dialog(act, dataTable(r.results[0].columns, r.results[0].rows), [], true);
        }
        sel.clear();
        if(box.isConnected && S.db===db){await reloadTables();if(box.isConnected) renderMain();}
        } finally { bulkBusy=false;updateBulk(); }
      }),
    }, 'Go');

    const updateBulk = () => {
      bulkCount.textContent = sel.size ? `${sel.size} selected` : '';
      applyBulk.disabled = bulkBusy || !sel.size || !bulkAct.value;
    };
    bulkAct.addEventListener('change', updateBulk);

    const tbody = el('tbody', {}), boxes = [];
    const draw = () => {
      const q = filter.value.toLowerCase();
      boxes.length = 0;
      tbody.replaceChildren(...list.filter((tb) => !q || tb.name.toLowerCase().includes(q)).map((tb) => {
        const cb = el('input', {
          type: 'checkbox',
          checked: sel.has(tb.name),
          onchange: (e) => { if (e.target.checked) sel.add(tb.name); else sel.delete(tb.name); updateBulk(); },
        });
        boxes.push({ name: tb.name, cb });
        return el('tr', {},
          el('td', { class: 'act' }, cb),
          el('td', {}, el('a', { href: hashFor(S.db, tb.name), style: 'font-weight:700;' }, tb.name)),
          el('td', {}, el('span', { class: 'badge' }, tb.type)),
          el('td', {}, tb.engine || '-'),
          el('td', { class: 'num' }, tb.rows != null ? fmtNum(tb.rows) : '-'),
          el('td', { class: 'num' }, fmtBytes(tb.size)),
          el('td', {}, tb.collation || '-'),
          el('td', { class: 'act' },
            el('button', { class: 'link', onclick: () => goTab(S.db, tb.name, 'browse') }, t('tab_browse')),
            el('button', { class: 'link', onclick: () => goTab(S.db, tb.name, 'structure') }, t('tab_structure')),
            tb.type === 'table' ? el('button', { class: 'link', onclick: () => goTab(S.db, tb.name, 'insert') }, t('tab_insert')) : null,
            tb.type === 'table' ? el('button', {
              class: 'link danger',
              onclick: () => guard(async () => {
                if (!confirm(`Truncate '${tb.name}'?`)) return;
                await api('table/empty', { db: S.db, table: tb.name });
                toast('Truncated');
                await reloadTables();
                renderMain();
              }),
            }, 'Truncate') : null));
      }));
    };
    filter.addEventListener('input', draw);
    draw();

    put(box,
      el('div', { class: 'bar' }, filter, el('span', { class: 'muted grow' }, `${list.length} items · ${info ? fmtBytes(info.size) : ''}`),
        el('button', { class: 'primary', onclick: () => goTab(S.db, null, 'create') }, `+ ${t('tab_create')}`)),
      list.length ? [
        el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {},
          el('th', { class: 'act' }, el('input', { type: 'checkbox', onchange: (e) => { boxes.forEach((b) => { b.cb.checked = e.target.checked; if (e.target.checked) sel.add(b.name); else sel.delete(b.name); }); updateBulk(); } })),
          [t('col_tbl'), t('col_type'), 'Engine', t('col_rows'), t('col_size'), 'Collation', t('col_act')].map((x) => el('th', {}, x)))), tbody)),
        el('div', { class: 'bar' }, bulkAct, applyBulk, bulkCount),
      ] : el('p', { class: 'muted' }, t('side_none')));
  },

  async qbe(box) {
    const sc = await getSchema(), tNames = Object.keys(sc.tables);
    if (!tNames.length) { put(box, el('p', { class: 'muted' }, t('side_none'))); return; }
    const selectedTables = new Set([tNames[0]]);
    let pickedCols = [], wheres = [];
    const orderCol = el('select', {}), orderDir = el('select', {}, el('option', { value: 'ASC' }, 'ASC'), el('option', { value: 'DESC' }, 'DESC'));
    const distinctCb = el('input', { type: 'checkbox' }), limitInp = el('input', { type: 'number', value: '50', min: 1, style: 'width:80px;' });
    const sqlPreview = el('pre', { class: 'code' }), out = el('div', {});
    const colOptions = () => [...selectedTables].flatMap((tb) => (sc.tables[tb]?.columns || []).map((c) => `${tb}.${c.name}`));

    const buildSql = () => {
      const tbls = [...selectedTables];
      if (!tbls.length) return '-- Select table';
      const selList = pickedCols.length
        ? pickedCols.map((p) => {
          const ref = `${qi(p.table)}.${qi(p.col)}`;
          const expr = p.agg ? `${p.agg}(${ref})` : ref;
          return p.alias ? `${expr} AS ${qi(p.alias)}` : expr;
        }).join(', ')
        : tbls.map((tb) => `${qi(tb)}.*`).join(', ');
      let from = qi(tbls[0]);
      const joined = new Set([tbls[0]]);
      for (let i = 1; i < tbls.length; i++) {
        const tb = tbls[i];
        const fk = sc.fks.find((f) => (f.t === tb && joined.has(f.refTable)) || (f.refTable === tb && joined.has(f.t)));
        from += fk
          ? `\nLEFT JOIN ${qi(tb)} ON ${fk.t === tb ? `${qi(tb)}.${qi(fk.col)} = ${qi(fk.refTable)}.${qi(fk.refCol)}` : `${qi(tb)}.${qi(fk.refCol)} = ${qi(fk.t)}.${qi(fk.col)}`}`
          : `\nCROSS JOIN ${qi(tb)}`;
        joined.add(tb);
      }
      const wParts = wheres.filter((w) => w.colExpr).map((w) => {
        const [tb, c] = w.colExpr.split('.'), col = `${qi(tb)}.${qi(c)}`;
        if (w.op === 'IS NULL' || w.op === 'IS NOT NULL') return `${col} ${w.op}`;
        if (w.op === 'LIKE %...%') return `${col} LIKE ${strLit('%' + w.val + '%')}`;
        if (w.op === 'IN (...)') {
          const vals = w.val.split(',').map((x) => x.trim()).filter((x) => x !== '');
          return vals.length ? `${col} IN (${vals.map(strLit).join(', ')})` : '1=0';
        }
        return `${col} ${w.op} ${/^-?\d+(\.\d+)?$/.test(w.val) && !/^(LIKE|NOT LIKE|REGEXP)$/i.test(w.op) ? w.val : strLit(w.val)}`;
      });
      const hasAgg = pickedCols.some((p) => p.agg);
      const nonAggs = pickedCols.filter((p) => !p.agg).map((p) => `${qi(p.table)}.${qi(p.col)}`);
      let q = `SELECT ${distinctCb.checked ? 'DISTINCT ' : ''}${selList}\nFROM ${from}`;
      if (wParts.length) q += `\nWHERE ${wParts.join('\n  AND ')}`;
      if (hasAgg && nonAggs.length) q += `\nGROUP BY ${nonAggs.join(', ')}`;
      if (orderCol.value) { const [tb, c] = orderCol.value.split('.'); q += `\nORDER BY ${qi(tb)}.${qi(c)} ${orderDir.value}`; }
      if (limitInp.value) q += `\nLIMIT ${parseInt(limitInp.value, 10) || 50}`;
      return q + ';';
    };

    const colsBox = el('div', {}), whereBox = el('div', {});
    const updateSql = () => { sqlPreview.textContent = buildSql(); };
    const refreshControls = () => {
      const opts = colOptions(), prevOrd = orderCol.value;
      pickedCols = pickedCols.filter((p) => opts.includes(`${p.table}.${p.col}`));
      wheres = wheres.filter((w) => opts.includes(w.colExpr));
      orderCol.replaceChildren(el('option', { value: '' }, '— ORDER BY —'), ...opts.map((o) => el('option', { value: o }, o)));
      orderCol.value = opts.includes(prevOrd) ? prevOrd : '';
      colsBox.replaceChildren(...pickedCols.map((p, i) => el('div', { class: 'filter-row' },
        el('select', { value: `${p.table}.${p.col}`, onchange: (e) => { const [tb, c] = e.target.value.split('.'); p.table = tb; p.col = c; updateSql(); } }, opts.map((o) => el('option', { value: o }, o))),
        el('select', { value: p.agg, onchange: (e) => { p.agg = e.target.value; updateSql(); } }, ['', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].map((a) => el('option', { value: a }, a || 'None'))),
        el('input', { value: p.alias, placeholder: 'Alias', style: 'width:120px;', oninput: (e) => { p.alias = e.target.value; updateSql(); } }),
        el('button', { class: 'link danger', onclick: () => { pickedCols.splice(i, 1); refreshControls(); } }, t('delete')))));
      whereBox.replaceChildren(...wheres.map((w, i) => el('div', { class: 'filter-row' },
        el('select', { value: w.colExpr, onchange: (e) => { w.colExpr = e.target.value; updateSql(); } }, opts.map((o) => el('option', { value: o }, o))),
        el('select', { value: w.op, onchange: (e) => { w.op = e.target.value; updateSql(); } }, FILTER_OPS.map((o) => el('option', { value: o }, o))),
        el('input', { value: w.val, placeholder: 'Value', oninput: (e) => { w.val = e.target.value; updateSql(); } }),
        el('button', { class: 'link danger', onclick: () => { wheres.splice(i, 1); refreshControls(); } }, t('delete')))));
      updateSql();
    };

    const tblPicker = el('div', { class: 'drawer' }, el('h3', {}, 'Tables'), ...tNames.map((tb) => el('label', { style: 'display:flex;gap:6px;align-items:center;margin:4px 0;' },
      el('input', { type: 'checkbox', checked: selectedTables.has(tb), onchange: (e) => { if (e.target.checked) selectedTables.add(tb); else selectedTables.delete(tb); refreshControls(); } }), tb)));

    [distinctCb, orderCol, orderDir, limitInp].forEach((x) => x.addEventListener('change', updateSql));
    refreshControls();

    const qbeMain = el('div', {},
      el('div', { class: 'drawer' },
        el('div', { class: 'bar', style: 'margin-top:0;' },
          el('h3', { style: 'margin:0;' }, 'Columns'),
          el('button', { class: 'sm', onclick: () => { const opts = colOptions(); if (!opts.length) return; const [tb, c] = opts[0].split('.'); pickedCols.push({ table: tb, col: c, agg: '', alias: '' }); refreshControls(); } }, '+ Column')),
        colsBox,
        el('div', { class: 'bar' },
          el('h3', { style: 'margin:0;' }, 'WHERE'),
          el('button', { class: 'sm', onclick: () => { const opts = colOptions(); if (!opts.length) return; wheres.push({ colExpr: opts[0], op: '=', val: '' }); refreshControls(); } }, '+ Condition')),
        whereBox,
        el('div', { class: 'bar' }, el('label', {}, distinctCb, ' DISTINCT'), orderCol, orderDir, 'LIMIT', limitInp)),
      sqlPreview,
      el('div', { class: 'bar' },
        el('button', { class: 'primary', onclick: () => guard(async () => { showResults(out, await runSql(buildSql()), 'qbe'); }) }, t('run')),
        el('button', { onclick: () => { S.draft = buildSql(); S.tab = 'sql'; renderMain(); } }, 'SQL Studio'))
    );

    put(box, el('div', { class: 'qbe-grid' }, tblPicker, qbeMain), out);
  },

  async create(box) {
    const colls = await api('collations').catch(() => ['utf8mb4_unicode_ci']);
    const rows = [{ name: 'id', type: 'INT', len: '', attr: 'UNSIGNED', nn: true, ai: true, index: 'PRIMARY', defMode: 'NONE', def: '', collation: '', comment: '' }];
    const tname = el('input', { placeholder: 'Table name' });
    const engine = el('select', {}, ['InnoDB', 'Aria', 'MyISAM', 'MEMORY'].map((e) => el('option', { value: e }, e)));
    const tblColl = el('select', { value: 'utf8mb4_unicode_ci' }, colls.map((c) => el('option', { value: c }, c)));
    const tblComment = el('input', { placeholder: 'Comment' });
    const list = el('div', {});

    const draw = () => list.replaceChildren(...rows.map((r, i) => {
      const lenInp = el('input', { value: r.len, placeholder: 'Len', style: 'width:95px;', oninput: (e) => { r.len = e.target.value; } });
      const defInp = el('input', { value: r.def, placeholder: 'Default', style: 'width:110px;', disabled: r.defMode !== 'USER', oninput: (e) => { r.def = e.target.value; } });
      return el('div', { class: 'colrow' },
        el('strong', { style: 'min-width:22px;' }, `${i + 1}.`),
        el('input', { value: r.name, placeholder: 'Column', oninput: (e) => { r.name = e.target.value; } }),
        el('select', { value: r.type, onchange: (e) => { r.type = e.target.value; if (!r.len && LENGTH_DEFAULTS[r.type]) { r.len = LENGTH_DEFAULTS[r.type]; lenInp.value = r.len; } } }, TYPES.map((tp) => el('option', { value: tp }, tp))),
        lenInp,
        el('select', { value: r.defMode, onchange: (e) => { r.defMode = e.target.value; defInp.disabled = r.defMode !== 'USER'; } }, [['NONE', 'None'], ['USER', 'Custom'], ['NULL', 'NULL'], ['CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP']].map(([v, l]) => el('option', { value: v }, l))),
        defInp,
        el('select', { value: r.attr, onchange: (e) => { r.attr = e.target.value; } }, [['', '— Attr —'], ['UNSIGNED', 'UNSIGNED'], ['ZEROFILL', 'ZEROFILL'], ['UNSIGNED ZEROFILL', 'UNSIGNED ZEROFILL'], ['ON UPDATE CURRENT_TIMESTAMP', 'ON UPDATE CURRENT_TIMESTAMP']].map(([v, l]) => el('option', { value: v }, l))),
        el('select', { value: r.index, onchange: (e) => { r.index = e.target.value; } }, [['', '— Index —'], ['PRIMARY', 'PRIMARY'], ['UNIQUE', 'UNIQUE'], ['INDEX', 'INDEX'], ['FULLTEXT', 'FULLTEXT']].map(([v, l]) => el('option', { value: v }, l))),
        el('label', {}, el('input', { type: 'checkbox', checked: r.nn, onchange: (e) => { r.nn = e.target.checked; } }), ' NN'),
        el('label', {}, el('input', { type: 'checkbox', checked: r.ai, onchange: (e) => { r.ai = e.target.checked; } }), ' A_I'),
        el('input', { value: r.comment, placeholder: 'Comment', style: 'width:110px;', oninput: (e) => { r.comment = e.target.value; } }),
        i > 0 ? el('button', { class: 'sm', onclick: () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); } }, '↑') : null,
        rows.length > 1 ? el('button', { class: 'link danger', onclick: () => { rows.splice(i, 1); draw(); } }, t('delete')) : null);
    }));
    draw();

    const validateAndBuild = () => {
      if (!tname.value.trim()) throw new Error('Table name required');
      if (rows.some((r) => !r.name.trim())) throw new Error('All columns must have a name');
      return buildCreate(tname.value.trim(), rows, engine.value, tblColl.value, tblComment.value.trim());
    };

    put(box, el('div', { class: 'bar' }, tname, engine, tblColl, tblComment), list,
      el('div', { class: 'bar' },
        el('button', { onclick: () => { rows.push({ name: '', type: 'VARCHAR', len: '255', attr: '', nn: false, ai: false, index: '', defMode: 'NONE', def: '', collation: '', comment: '' }); draw(); } }, '+ Column'),
        el('button', { onclick: () => guard(() => dialog('SQL', el('pre', { class: 'code' }, validateAndBuild()), [], true)) }, t('ins_preview_sql')),
        el('button', { class: 'primary', onclick: () => guard(async () => { await runSql(validateAndBuild()); toast('Created'); await reloadTables(); goTab(S.db, tname.value.trim(), 'structure'); }) }, t('tab_create'))));
  },

  async db_ops(box) {
    const colls = await api('collations').catch(() => ['utf8mb4_unicode_ci']), info = currentDb();
    const coll = el('select', { value: info?.collation || 'utf8mb4_unicode_ci' }, colls.map((c) => el('option', { value: c }, c)));
    const copyName = el('input', { value: S.db + '_copy' });
    const copyData = el('input', { type: 'checkbox', checked: true });
    const privBox = el('div', {});

    runSql(`SELECT GRANTEE, PRIVILEGE_TYPE, IS_GRANTABLE FROM information_schema.SCHEMA_PRIVILEGES WHERE TABLE_SCHEMA = ${strLit(S.db)}`, '')
      .then((r) => {
        const rows = r.results[0]?.rows || [];
        privBox.replaceChildren(rows.length ? dataTable(['Grantee', 'Privilege', 'Grantable'], rows) : el('p', { class: 'muted' }, '—'));
      })
      .catch(() => { });

    put(box,
      el('h2', {}, 'Collation'),
      el('div', { class: 'bar' }, coll, el('button', { onclick: () => guard(async () => { await runSql(`ALTER DATABASE ${qi(S.db)} CHARACTER SET ${coll.value.split('_')[0]} COLLATE ${coll.value}`, ''); toast('Saved'); await loadDbs(); renderMain(); }) }, t('save'))),
      el('h2', {}, 'Copy Database'),
      el('div', { class: 'bar' }, copyName, el('label', {}, copyData, ' With data'), el('button', {
        class: 'primary',
        onclick: () => guard(async () => {
          const target = copyName.value.trim();
          if (!target) throw new Error('Target name required');
          await api('db/create', { name: target, collation: info?.collation || 'utf8mb4_unicode_ci' });
          const stmts = ['SET FOREIGN_KEY_CHECKS=0;'];
          for (const tb of S.tables.filter((x) => x.type === 'table')) {
            stmts.push(`CREATE TABLE ${qi(target)}.${qi(tb.name)} LIKE ${qi(S.db)}.${qi(tb.name)};`);
            if (copyData.checked) stmts.push(`INSERT INTO ${qi(target)}.${qi(tb.name)} SELECT * FROM ${qi(S.db)}.${qi(tb.name)};`);
          }
          stmts.push('SET FOREIGN_KEY_CHECKS=1;');
          await runSql(stmts.join('\n'), '');
          toast('Copied');
          await loadDbs();
          renderSide();
        }),
      }, t('copy'))),
      el('h2', {}, 'Schema Privileges'), privBox,
      info && !info.system ? [
        el('h2', {}, 'Drop Database'),
        el('div', { class: 'bar' }, el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop '${S.db}'?`)) return; await api('db/drop', { name: S.db }); toast('Dropped'); location.hash = '#/'; }) }, `Drop '${S.db}'`)),
      ] : null);
  },

  async io(box) {
    const ta = el('textarea', { class: 'sql', rows: 9, spellcheck: 'false', placeholder: 'Paste SQL or choose .sql file…' });
    const file = el('input', { type: 'file', accept: '.sql,.txt', onchange: async (e) => { const f = e.target.files[0]; if (f) ta.value = await f.text(); } });
    const fkOff = el('input', { type: 'checkbox', checked: true });
    put(box,
      el('h2', {}, t('export')), exportPanel(null),
      el('h2', {}, 'Import SQL'),
      el('div', { class: 'bar' }, file, el('label', {}, fkOff, ' FOREIGN_KEY_CHECKS=0')),
      ta,
      el('div', { class: 'bar' }, el('button', {
        class: 'primary',
        onclick: () => guard(async () => {
          const raw = ta.value.trim();
          if (!raw) throw new Error('SQL is empty');
          const hasDelim = /^\s*DELIMITER\s+/im.test(raw);
          const payload = fkOff.checked && !hasDelim
            ? `SET FOREIGN_KEY_CHECKS=0;\n${raw}\nSET FOREIGN_KEY_CHECKS=1;`
            : raw;
          const r = await runSqlMulti(payload);
          toast(`Imported ${r.results.length} statements`);
          ta.value = '';
          await loadDbs();
          await reloadTables();
        }),
      }, 'Import SQL')));
  },

  async search(box) {
    const q = el('input', { type: 'search', placeholder: 'Search term…' });
    const mode = el('select', {}, [['api', 'LIKE %...%'], ['exact', 'Exact (=)'], ['regex', 'REGEXP']].map(([v, l]) => el('option', { value: v }, l)));
    const out = el('div', {});
    const renderFoundTable = (found, onOpen) => (
      found.length
        ? el('div', { class: 'scroll' },
          el('table', {},
            el('thead', {}, el('tr', {}, [t('col_tbl'), 'Matches', ''].map((x) => el('th', {}, x)))),
            el('tbody', {}, found.map((f) => el('tr', {},
              el('td', {}, f.table),
              el('td', { class: 'num' }, f.count),
              el('td', { class: 'act' }, el('button', { class: 'link', onclick: () => onOpen(f) }, t('open'))))
            ))
          )
        )
        : el('p', { class: 'muted' }, t('no_match'))
    );

    const run = () => guard(async () => {
      if (!q.value) throw new Error('Enter search term');
      out.replaceChildren(el('p', { class: 'muted' }, 'Searching…'));
      if (mode.value === 'api') {
        const r = await api(`search?db=${enc(S.db)}&q=${enc(q.value)}`);
        out.replaceChildren(renderFoundTable(r.found, (f) => {
          S.pendingQ = q.value;
          S.browse.q = q.value;
          goTab(S.db, f.table, 'browse');
        }));
      } else {
        const sc = await getSchema(), op = mode.value === 'exact' ? '=' : 'REGEXP', found = [];
        for (const [tb, info] of Object.entries(sc.tables)) {
          if (info.type === 'view' || !info.columns.length) continue;
          const cond = info.columns.map((c) => `CAST(${qi(c.name)} AS CHAR) ${op} ${strLit(q.value)}`).join(' OR ');
          const r = await runSql(`SELECT COUNT(*) FROM ${qi(tb)} WHERE ${cond}`).catch(() => null);
          const cnt = Number(r?.results?.[0]?.rows?.[0]?.[0] || 0);
          if (cnt > 0) found.push({ table: tb, count: cnt });
        }
        out.replaceChildren(renderFoundTable(found, (f) => goTab(S.db, f.table, 'browse')));
      }
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    put(box, el('div', { class: 'bar' }, q, mode, el('button', { class: 'primary', onclick: run }, t('search'))), out);
  },

  async er(box) {
    const sc = await getSchema(), names = Object.keys(sc.tables);
    if (!names.length) { put(box, el('p', { class: 'muted' }, t('side_none'))); return; }
    const W = 215, ROW = 18, HEAD = 28, MAXC = 14, GAP = 55;
    const perRow = Math.max(1, Math.ceil(Math.sqrt(names.length)));
    const pos = {};
    let rowTop = 25, rowMax = 0;
    names.forEach((n, i) => {
      const cols = Math.min(sc.tables[n].columns.length, MAXC) + (sc.tables[n].columns.length > MAXC ? 1 : 0);
      const h = HEAD + cols * ROW + 8;
      if (i && i % perRow === 0) { rowTop += rowMax + GAP; rowMax = 0; }
      pos[n] = { x: 25 + (i % perRow) * (W + GAP), y: rowTop, w: W, h };
      rowMax = Math.max(rowMax, h);
    });
    const baseW = 50 + perRow * (W + GAP), baseH = rowTop + rowMax + 50;
    let zoom = 1;
    const root = svg('svg', { width: baseW, height: baseH, viewBox: `0 0 ${baseW} ${baseH}`, xmlns: SVG });
    const linesG = svg('g', {}), boxesG = svg('g', {});
    root.append(
      svg('defs', {}, svg('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#2563eb' }))),
      linesG,
      boxesG
    );
    const colY = (tb, col) => {
      const i = sc.tables[tb].columns.findIndex((c) => c.name === col);
      return pos[tb].y + HEAD + (Math.min(i < 0 ? 0 : i, MAXC) + 0.5) * ROW;
    };
    const drawLines = () => {
      linesG.replaceChildren(...sc.fks.filter((f) => pos[f.t] && pos[f.refTable]).map((f) => {
        const a = pos[f.t], b = pos[f.refTable], aRight = a.x + a.w / 2 < b.x + b.w / 2;
        const x1 = aRight ? a.x + a.w : a.x, x2 = aRight ? b.x : b.x + b.w;
        const y1 = colY(f.t, f.col), y2 = colY(f.refTable, f.refCol), mx = (x1 + x2) / 2;
        return svg('path', { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.8, 'marker-end': 'url(#arrow)' });
      }));
    };
    names.forEach((n) => {
      const p = pos[n], info = sc.tables[n];
      const g = svg('g', { transform: `translate(${p.x},${p.y})`, class: 'er-table' },
        svg('rect', { width: p.w, height: p.h, rx: 7, fill: '#fff', stroke: '#0f172a', 'stroke-width': 1.4 }),
        svg('rect', { width: p.w, height: HEAD, rx: 7, fill: info.type === 'view' ? '#475569' : '#0f172a' }),
        svg('text', { x: 10, y: 18, fill: '#f0db4f', 'font-size': 13, 'font-weight': 700, 'font-family': 'Segoe UI, sans-serif' }, n),
        info.columns.slice(0, MAXC).map((c, i) => svg('text', { x: 10, y: HEAD + (i + 0.5) * ROW + 4, 'font-size': 11.5, fill: '#0f172a', 'font-family': 'Consolas, monospace', 'font-weight': c.key === 'PRI' ? 700 : 400 }, `${c.key === 'PRI' ? 'PK ' : ''}${c.name} : ${c.type}`.slice(0, 31))));
      g.style.cursor = 'grab';
      let drag = null;
      g.addEventListener('pointerdown', (e) => { drag = { x: e.clientX / zoom - p.x, y: e.clientY / zoom - p.y }; try { g.setPointerCapture(e.pointerId); } catch { } });
      g.addEventListener('pointermove', (e) => { if (!drag) return; p.x = Math.max(0, e.clientX / zoom - drag.x); p.y = Math.max(0, e.clientY / zoom - drag.y); g.setAttribute('transform', `translate(${p.x},${p.y})`); drawLines(); });
      g.addEventListener('pointerup', () => { drag = null; });
      g.addEventListener('dblclick', () => goTab(S.db, n, 'structure'));
      boxesG.append(g);
    });
    drawLines();

    const applyZoom = (z) => {
      zoom = Math.min(2, Math.max(0.4, z));
      root.setAttribute('width', String(Math.round(baseW * zoom)));
      root.setAttribute('height', String(Math.round(baseH * zoom)));
    };
    put(box,
      el('div', { class: 'bar' }, el('span', { class: 'muted grow' }, `${names.length} tables · ${sc.fks.length} FK`),
        el('button', { class: 'sm', onclick: () => applyZoom(zoom - 0.15) }, '−'),
        el('button', { class: 'sm', onclick: () => applyZoom(1) }, '100%'),
        el('button', { class: 'sm', onclick: () => applyZoom(zoom + 0.15) }, '+'),
        el('button', { class: 'sm primary', onclick: () => downloadText(`${S.db}_er.svg`, new XMLSerializer().serializeToString(root), 'image/svg+xml') }, 'SVG')),
      el('div', { class: 'scroll er' }, root));
  },

  async objects(box) {
    const o = await api('objects?db=' + enc(S.db));
    const edit = (type, name, code) => {
      if (type === 'VIEW') {
        S.draft = `DROP VIEW IF EXISTS ${qi(name)};\n${code}`;
      } else {
        S.draft = `DELIMITER //\nDROP ${type} IF EXISTS ${qi(name)}//\n${code}//\nDELIMITER ;`;
      }
      S.tab = 'sql';
      renderMain();
    };
    const showCode = (type, name) => guard(async () => {
      const { sql } = await api(`object/code?db=${enc(S.db)}&type=${type}&name=${enc(name)}`);
      dialog(`${type} ${name}`, el('pre', { class: 'code' }, sql), [el('button', { onclick: () => edit(type, name, sql) }, t('edit'))], true);
    });
    const drop = (type, name) => guard(async () => {
      if (!confirm(`Drop ${type} '${name}'?`)) return;
      await api('object/drop', { db: S.db, type, name });
      toast('Dropped');
      await reloadTables();
      renderMain();
    });
    const execRoutine = (type, name) => guard(async () => {
      const pRes = await runSql(`SELECT PARAMETER_NAME, PARAMETER_MODE, DTD_IDENTIFIER FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = ${strLit(S.db)} AND SPECIFIC_NAME = ${strLit(name)} AND PARAMETER_NAME IS NOT NULL ORDER BY ORDINAL_POSITION`);
      const params = pRes.results[0]?.rows || [];
      const inps = params.map(([pName, pMode, pType]) => ({ pName, pMode, inp: el('input', { placeholder: `${pMode} ${pType}` }) }));
      const resBox = el('div', {});
      dialog(`${type} ${name}`, el('div', {}, inps.length ? el('div', { class: 'form' }, inps.map((x) => el('div', { class: 'field' }, el('label', {}, `${x.pName} (${x.pMode})`), x.inp))) : el('p', { class: 'muted' }, 'No parameters'), resBox),
        [el('button', {
          class: 'primary',
          onclick: () => guard(async () => {
            const args = inps.map((x) => {
              const v = x.inp.value.trim();
              if (x.pMode === 'OUT') return `@_${x.pName}`;
              return v === '' || /^NULL$/i.test(v) ? 'NULL' : /^-?\d+(\.\d+)?$/.test(v) ? v : strLit(v);
            }).join(', ');
            showResults(resBox, await runSql(type === 'PROCEDURE' ? `CALL ${qi(name)}(${args});` : `SELECT ${qi(name)}(${args}) AS result;`), name);
          }),
        }, t('run'))], true);
    });

    const make = (title, type, tpl, head, rows) => [
      el('div', { class: 'bar' }, el('h2', { class: 'grow' }, `${title} (${rows.length})`), el('button', { class: 'sm', onclick: () => { S.draft = tpl; S.tab = 'sql'; renderMain(); } }, `+ ${type}`)),
      rows.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, [...head, t('col_act')].map((x) => el('th', {}, x)))), el('tbody', {}, rows))) : el('p', { class: 'muted' }, t('side_none')),
    ];
    const actions = (type, name, extra) => el('td', { class: 'act' }, extra, el('button', { class: 'link', onclick: () => showCode(type, name) }, 'Code'), el('button', { class: 'link danger', onclick: () => drop(type, name) }, t('delete')));

    put(box,
      make('View', 'VIEW', 'CREATE OR REPLACE VIEW v_name AS\nSELECT * FROM table_name;', ['Name'], o.views.map((v) => el('tr', {}, el('td', {}, el('strong', {}, v.name)), actions('VIEW', v.name, el('button', { class: 'link', onclick: () => goTab(S.db, v.name, 'browse') }, t('tab_browse')))))),
      make('Procedure / Function', 'PROCEDURE', 'DELIMITER //\nCREATE PROCEDURE sp_name(IN p INT)\nBEGIN\n  SELECT p AS value;\nEND//\nDELIMITER ;', ['Name', 'Type', 'Definer'], o.routines.map((r) => el('tr', {}, el('td', {}, el('strong', {}, r.name)), el('td', {}, r.type), el('td', {}, r.definer), actions(r.type, r.name, el('button', { class: 'link', onclick: () => execRoutine(r.type, r.name) }, t('run')))))),
      make('Trigger', 'TRIGGER', 'CREATE TRIGGER trg_name BEFORE INSERT ON table_name FOR EACH ROW\n  SET NEW.col = TRIM(NEW.col);', ['Name', 'Table', 'Timing', 'Event'], o.triggers.map((tr) => el('tr', {}, el('td', {}, el('strong', {}, tr.name)), el('td', {}, tr.tbl), el('td', {}, tr.timing), el('td', {}, tr.event), actions('TRIGGER', tr.name)))),
      make('Event', 'EVENT', 'CREATE EVENT ev_name ON SCHEDULE EVERY 1 DAY\nDO DELETE FROM table_name;', ['Name', 'Status', 'Type'], o.events.map((ev) => el('tr', {}, el('td', {}, el('strong', {}, ev.name)), el('td', {}, ev.status), el('td', {}, ev.type), actions('EVENT', ev.name, el('button', { class: 'link', onclick: () => guard(async () => { const next = ev.status === 'ENABLED' ? 'DISABLE' : 'ENABLE'; await runSql(`ALTER EVENT ${qi(ev.name)} ${next}`); renderMain(); }) }, ev.status === 'ENABLED' ? 'Disable' : 'Enable'))))));
  },
};