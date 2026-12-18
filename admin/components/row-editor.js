import { S } from '../core/state.js';
import { SQL_FUNCS } from '../core/constants.js';
import { t } from '../core/i18n.js';
import { el, dialog, fmtBytes, guard, toast } from '../core/dom.js';
import { api, blobUrlFor, runSql } from '../core/api.js';
import { fileToBase64, fileToHex, qi, sqlVal, strLit } from '../core/sql-utils.js';

const defaultLabel = (c) => (/auto_increment/i.test(c.extra) ? t('ins_auto') : c.dflt != null ? t('ins_dflt') + c.dflt : '');

function parseEnumChoices(typeStr) {
  const m = /^(enum|set)\((.+)\)$/i.exec(typeStr.trim());
  if (!m) return null;
  const out = [];
  const re = /'((?:[^']|'')*)'/g;
  let k;
  while ((k = re.exec(m[2])) !== null) out.push(k[1].replace(/''/g, "'"));
  return { kind: m[1].toLowerCase(), options: out };
}

function nowFormatted(typeStr) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  if (/^date$/i.test(typeStr)) return date;
  if (/^time$/i.test(typeStr)) return time;
  if (/^year/i.test(typeStr)) return String(d.getFullYear());
  return `${date} ${time}`;
}

export function insertRowTable(cols, values, insert, blobUrl, opts = {}) {
  const fkMap = opts.fkMap || {};
  const useFuncs = opts.allowFunctions !== false;
  const onDirty = opts.onDirty || (() => { });

  const fields = cols.map((c, i) => {
    const v = values ? values[i] : undefined;
    const isBlobCol = /blob|binary/i.test(c.dataType || c.type);
    const hasBlob = v !== undefined && v !== null && typeof v === 'object';
    const fk = fkMap[c.name];
    const isAI = /auto_increment/i.test(c.extra);
    const enumInfo = parseEnumChoices(c.type);
    const isInt = /^(tinyint|smallint|mediumint|int|bigint|decimal|float|double)/i.test(c.type);
    const isDate = /^(date|datetime|timestamp|time|year)/i.test(c.type);
    const vcLen = /varchar\((\d+)\)/i.exec(c.type);
    const isLong = /text|json/i.test(c.type) || (vcLen && Number(vcLen[1]) >= 80);

    const dfltIsNull = c.dflt === null || /^NULL$/i.test(String(c.dflt));
    const startNull = v === null || (insert && v === undefined && c.nullable && dfltIsNull && !isAI);
    const nul = c.nullable ? el('input', { type: 'checkbox', checked: startNull, 'aria-label': `NULL ${c.name}` }) : null;

    const fnSel = useFuncs && !isBlobCol ? el('select', { 'aria-label': `Function ${c.name}`, style: 'width:100%;' },
      SQL_FUNCS.map((f) => el('option', { value: f.name }, f.label))) : null;

    let ctrl, fileInput = null, fkExtra = null, quickBtn = null, valCellContent;

    if (isBlobCol) {
      fileInput = el('input', { type: 'file', 'aria-label': `File ${c.name}` });
      fileInput.addEventListener('change', () => {
        if (nul && fileInput.files[0]) nul.checked = false;
        onDirty();
      });
      const link = hasBlob && blobUrl
        ? el('a', { href: blobUrl(c.name), class: 'dl' }, `Download (${fmtBytes(v.blob)})`)
        : null;
      valCellContent = el('div', { class: 'insert-val-box' }, fileInput, link);
    } else {
      if (enumInfo && enumInfo.kind === 'enum') {
        ctrl = el('select', { 'aria-label': c.name, disabled: startNull },
          el('option', { value: '' }, t('ins_choose')),
          enumInfo.options.map((o) => el('option', { value: o, selected: v != null && String(v) === o }, o)));
        if (v != null) ctrl.value = String(v);
      } else if (isLong) {
        ctrl = el('textarea', {
          rows: 2,
          'aria-label': c.name,
          placeholder: insert ? defaultLabel(c) : '',
          disabled: startNull,
        });
        if (v != null) ctrl.value = String(v);
      } else {
        ctrl = el('input', {
          type: 'text',
          class: isInt ? 'num-sm' : '',
          'aria-label': c.name,
          placeholder: insert
            ? (defaultLabel(c) || (enumInfo ? enumInfo.options.join(', ') : (isDate ? 'YYYY-MM-DD HH:MM:SS' : '')))
            : '',
          disabled: startNull,
        });
        if (v != null) ctrl.value = String(v);
      }

      const syncDisabled = () => {
        const fnMeta = SQL_FUNCS.find((x) => x.name === (fnSel?.value || ''));
        const noArgFn = Boolean(fnMeta && fnMeta.name && fnMeta.args === 0);
        const isNulled = Boolean(nul?.checked);
        ctrl.disabled = isNulled || noArgFn;
        ctrl.classList.toggle('is-nulled', isNulled);
      };
      syncDisabled();

      if (nul) nul.addEventListener('change', () => { syncDisabled(); onDirty(); });
      if (fnSel) fnSel.addEventListener('change', () => { if (fnSel.value && nul) nul.checked = false; syncDisabled(); onDirty(); });
      ctrl.addEventListener('input', () => { if (nul) nul.checked = false; syncDisabled(); onDirty(); });
      ctrl.addEventListener('change', () => { if (nul && ctrl.value !== '') nul.checked = false; syncDisabled(); onDirty(); });

      const ctrlWrap = el('div', {
        class: 'insert-ctrl-wrap',
        onpointerdown: () => {
          if (nul && nul.checked) {
            nul.checked = false;
            syncDisabled();
            onDirty();
            setTimeout(() => ctrl.focus(), 0);
          }
        },
      }, ctrl);

      if (isDate) {
        quickBtn = el('button', {
          type: 'button',
          class: 'sm',
          onclick: () => {
            if (nul) nul.checked = false;
            if (fnSel) fnSel.value = '';
            syncDisabled();
            ctrl.value = nowFormatted(c.type);
            onDirty();
          },
        }, t('ins_now'));
      }

      if (fk) {
        const fkPicker = el('select', { style: 'max-width:175px;', hidden: true });
        fkPicker.addEventListener('change', () => {
          if (fkPicker.value !== '') {
            if (nul) nul.checked = false;
            if (fnSel) fnSel.value = '';
            syncDisabled();
            ctrl.value = fkPicker.value;
            onDirty();
          }
        });
        fkExtra = [
          el('button', {
            type: 'button',
            class: 'sm',
            onclick: () => guard(async () => {
              const res = await runSql(`SELECT DISTINCT ${qi(fk.refCol)} FROM ${qi(fk.refTable)} ORDER BY 1 LIMIT 200`);
              const rows = res.results[0]?.rows || [];
              fkPicker.replaceChildren(
                el('option', { value: '' }, `${fk.refTable}…`),
                ...rows.map((r) => el('option', { value: String(r[0]) }, String(r[0])))
              );
              fkPicker.hidden = false;
            }),
          }, t('ins_pick_fk')),
          fkPicker,
        ];
      }

      valCellContent = el('div', { class: 'insert-val-box' }, ctrlWrap, quickBtn, fkExtra);
      ctrl._syncDisabled = syncDisabled;
    }

    const badges = [
      c.key === 'PRI' ? el('span', { class: 'badge pri' }, 'PK') : null,
      isAI ? el('span', { class: 'badge ai' }, 'AI') : null,
      fk ? el('span', { class: 'badge fk' }, `FK→${fk.refTable}`) : null,
      c.key === 'UNI' ? el('span', { class: 'badge uni' }, 'UNI') : null,
      !c.nullable ? el('span', { class: 'badge nn' }, 'NN') : null,
    ];

    const tr = el('tr', {},
      el('td', { class: 'c-col' },
        el('div', { class: 'col-name-line' }, el('span', {}, c.name), badges),
        c.comment ? el('small', { style: 'display:block;font-weight:400;margin-top:2px;' }, c.comment) : null),
      el('td', { class: 'c-type' }, el('span', { class: 'col-type-pill' }, c.type)),
      el('td', { class: 'c-fn' }, fnSel || el('span', { class: 'muted' }, '—')),
      el('td', { class: 'c-null' }, nul || el('span', { class: 'muted' }, '')),
      el('td', { class: 'c-val' }, valCellContent));

    return { c, isBlobCol, fileInput, ctrl, nul, fnSel, orig: v, startNull, tr };
  });

  const tableEl = el('div', { class: 'insert-table-wrap' },
    el('table', { class: 'insert-table' },
      el('thead', {}, el('tr', {},
        el('th', {}, t('ins_col')), el('th', {}, t('ins_type')), el('th', {}, t('ins_fn')),
        el('th', { class: 'c-null' }, t('ins_null')), el('th', {}, t('ins_val')))),
      el('tbody', {}, fields.map((f) => f.tr))));

  return {
    node: tableEl,
    reset() {
      for (const f of fields) {
        if (f.fnSel) f.fnSel.value = '';
        if (f.nul) f.nul.checked = f.startNull;
        if (f.isBlobCol) {
          if (f.fileInput) f.fileInput.value = '';
        } else {
          f.ctrl.value = f.orig != null ? String(f.orig) : '';
          f.ctrl._syncDisabled?.();
        }
      }
    },
    hasFunctionsUsed: () => fields.some((f) => f.fnSel && f.fnSel.value !== ''),
    async buildSqlExprs(insertMode = true) {
      const pairs = [];
      for (const f of fields) {
        if (f.isBlobCol) {
          if (f.fileInput?.files[0]) {
            const hex = await fileToHex(f.fileInput.files[0]);
            pairs.push([f.c.name, hex ? `X'${hex}'` : "''"]);
          } else if (f.nul?.checked && (insertMode || f.orig !== null)) {
            pairs.push([f.c.name, 'NULL']);
          }
          continue;
        }
        const fnName = f.fnSel?.value || '';
        const fnMeta = SQL_FUNCS.find((x) => x.name === fnName);
        if (fnMeta && fnName) {
          if (fnMeta.args === 0) pairs.push([f.c.name, `${fnName}()`]);
          else if (fnMeta.args === 256) pairs.push([f.c.name, `${fnName}(${strLit(f.ctrl.value)}, 256)`]);
          else pairs.push([f.c.name, `${fnName}(${strLit(f.ctrl.value)})`]);
        } else if (f.nul?.checked) {
          if (insertMode || f.orig !== null) pairs.push([f.c.name, 'NULL']);
        } else {
          const val = f.ctrl.value;
          if (insertMode) {
            if (val !== '') pairs.push([f.c.name, strLit(val)]);
          } else if (val !== (f.orig === null ? '' : String(f.orig))) {
            pairs.push([f.c.name, strLit(val)]);
          }
        }
      }
      return pairs;
    },
    async collect(insertMode) {
      const o = {};
      for (const f of fields) {
        if (f.isBlobCol) {
          if (f.fileInput?.files[0]) o[f.c.name] = { __base64: await fileToBase64(f.fileInput.files[0]) };
          else if (f.nul?.checked) o[f.c.name] = null;
          continue;
        }
        const val = f.nul?.checked ? null : f.ctrl.value;
        if (insertMode) {
          if (val === null || val !== '') o[f.c.name] = val;
        } else if (val !== (f.orig === null ? null : String(f.orig))) {
          o[f.c.name] = val;
        }
      }
      return o;
    },
  };
}

export function editRow(cols, values, key, done, fkMap = {}) {
  const db=S.db,table=S.table; let saving=false;
  const form = insertRowTable(cols, values, false, blobUrlFor(key), { fkMap, allowFunctions: true });
  const dlg = dialog(`${t('edit')}`, form.node, [el('button', {
    class: 'primary',
    onclick: () => guard(async () => {
      if(saving)return; saving=true;
      try {
      if (form.hasFunctionsUsed()) {
        const pairs = await form.buildSqlExprs(false);
        if (!pairs.length) { dlg.close(); return; }
        const setSql = pairs.map(([c, v]) => `${qi(c)} = ${v}`).join(', ');
        const whrSql = Object.entries(key)
          .map(([c, v]) => (v === null ? `${qi(c)} IS NULL` : `${qi(c)} = ${sqlVal(v)}`))
          .join(' AND ');
        await runSql(`UPDATE ${qi(table)} SET ${setSql} WHERE ${whrSql} LIMIT 1`,db);
      } else {
        const vals = await form.collect(false);
        if (!Object.keys(vals).length) { dlg.close(); return; }
        await api('row/update', { db, table, key, values: vals });
      }
      dlg.close();
      toast('Saved');
      if(S.db===db && S.table===table)done();
      } finally {saving=false;}
    }),
  }, `Go · ${t('save')}`)], true);
}

export function copyRow(cols, values, done, fkMap = {}) {
  const v2 = values.map((v, i) => (/auto_increment/i.test(cols[i].extra) || (typeof v === 'object' && v !== null) ? undefined : v));
  const db=S.db,table=S.table; let saving=false;
  const form = insertRowTable(cols, v2, true, null, { fkMap, allowFunctions: true });
  const dlg = dialog(`${t('copy')}`, form.node, [el('button', {
    class: 'primary',
    onclick: () => guard(async () => {
      if(saving)return; saving=true;
      try {
      if (form.hasFunctionsUsed()) {
        const pairs = await form.buildSqlExprs(true);
        await runSql(`INSERT INTO ${qi(table)} (${pairs.map(([c]) => qi(c)).join(', ')}) VALUES (${pairs.map(([, v]) => v).join(', ')})`,db);
      } else {
        await api('row/insert', { db, table, values: await form.collect(true) });
      }
      dlg.close();
      toast('Inserted');
      if(S.db===db && S.table===table)done();
      } finally {saving=false;}
    }),
  }, 'Go')], true);
}