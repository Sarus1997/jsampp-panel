import { S, hashFor } from '../core/state.js';
import { t } from '../core/i18n.js';
import { el, fmtBytes, fmtNum, dialog, toast, downloadText } from '../core/dom.js';
import { toCsv, toMarkdown, toSqlInserts } from '../core/sql-utils.js';
import { goTab } from '../core/nav.js';
import { sheet } from './sheet.js';

export function inspectValueModal(col, val) {
  let content;
  const s = typeof val === 'string' ? val : JSON.stringify(val, null, 2);
  try {
    content = el('pre', { class: 'code' }, JSON.stringify(JSON.parse(s), null, 2));
  } catch {
    content = el('pre', { class: 'code' }, s);
  }
  dialog(String(col), content, [
    el('button', { onclick: async () => { try { await navigator.clipboard.writeText(s); toast('Copied'); } catch(e) { toast(e.message,true); } } }, t('copy')),
  ], true);
}

export function cellNode(v, link, colName) {
  if (v === null) return el('span', { class: 'null' }, 'NULL');
  if (v && typeof v === 'object' && v.blob != null) {
    return [
      el('span', { class: 'blob' }, `[BLOB ${fmtBytes(v.blob)}]`),
      link ? el('a', { href: link, class: 'dl', title: 'Download' }, ' ↓') : null,
    ];
  }
  const s = String(v);
  if (s.length > 160 || ((s.startsWith('{') || s.startsWith('[')) && s.length > 40)) {
    return [
      el('span', { title: s }, s.slice(0, 140) + (s.length > 140 ? '…' : '')),
      ' ',
      el('button', {
        class: 'link',
        style: 'padding:0 4px;font-size:0.6875rem;',
        onclick: (e) => { e.stopPropagation(); inspectValueModal(colName, s); },
      }, 'View'),
    ];
  }
  return s;
}

export function dataTable(cols, rows, opt = {}) {
  const boxes = [];
  const head = el('tr', {},
    opt.select ? el('th', { class: 'act' }, el('input', {
      type: 'checkbox',
      'aria-label': 'Select page',
      onchange: (e) => boxes.forEach((b, i) => { b.checked = e.target.checked; opt.select.toggle(i, e.target.checked); }),
    })) : null,
    opt.rowActions ? el('th', { class: 'act' }, t('col_act')) : null,
    cols.map((c) => el('th', {},
      opt.onSort
        ? el('button', { class: 'th', onclick: () => opt.onSort(c) }, c, opt.sort && opt.sort.col === c ? (opt.sort.dir === 'asc' ? ' ▲' : ' ▼') : '')
        : c,
      opt.fkMap?.[c] ? el('span', { class: 'badge fk', style: 'margin-left:5px;' }, 'FK') : null)));

  const body = rows.map((r, i) => {
    const cb = opt.select
      ? el('input', { type: 'checkbox', checked: opt.select.has(i), onchange: (e) => opt.select.toggle(i, e.target.checked) })
      : null;
    if (cb) boxes.push(cb);
    return el('tr', {},
      cb ? el('td', { class: 'act' }, cb) : null,
      opt.rowActions ? el('td', { class: 'act' }, opt.rowActions(i)) : null,
      r.map((v, ci) => {
        const col = cols[ci];
        const fk = opt.fkMap?.[col];
        return el('td', {
          class: opt.onCellDblClick ? 'cell-editable' : '',
          ondblclick: opt.onCellDblClick ? (ev) => opt.onCellDblClick(i, col, ev.currentTarget) : undefined,
        },
          cellNode(v, opt.blobLink ? opt.blobLink(i, col) : null, col),
          fk && v !== null && typeof v !== 'object' ? el('a', {
            class: 'fk-link',
            href: hashFor(S.db, fk.refTable),
            title: `${fk.refTable}.${fk.refCol} = ${v}`,
            onclick: (e) => {
              e.preventDefault();
              S.pendingFilter = { col: fk.refCol, op: '=', val: String(v) };
              goTab(S.db, fk.refTable, 'browse');
            },
          }, '↗') : null);
      }));
  });

  const grid = el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, body)));
  opt.decorate?.(grid);
  return opt.sheet ? sheet(grid, cols, rows, !!opt.onCellDblClick) : grid;
}

// Paginate the rendered rows only; exports retain every returned row.
export function resultPage(rows, page=1, size=100) {
  const pages=Math.max(1,Math.ceil(rows.length/size));
  page=Math.min(pages,Math.max(1,page));
  const start=(page-1)*size;
  return {page,pages,start,rows:rows.slice(start,start+size)};
}
function resultGrid(cols,rows) {
  const holder=el('div',{}), bar=el('div',{class:'bar result-pager'});
  const status=el('span',{class:'muted',role:'status'});
  const L=(th,en)=>document.documentElement.lang==='th'?th:en;
  let page=1;
  const prev=el('button',{class:'sm',onclick:()=>draw(page-1)},L('ก่อนหน้า','Previous'));
  const next=el('button',{class:'sm',onclick:()=>draw(page+1)},L('ถัดไป','Next'));
  const draw=n=>{
    const p=resultPage(rows,n);page=p.page;
    holder.replaceChildren(dataTable(cols,p.rows,{sheet:true}));
    status.textContent=`${rows.length?p.start+1:0}–${p.start+p.rows.length} / ${fmtNum(rows.length)} · ${page}/${p.pages}`;
    prev.disabled=page===1;next.disabled=page===p.pages;
  };
  bar.append(status,prev,next);
  draw(1);
  return el('div',{},holder,rows.length>100?bar:null);
}

export function showResults(out, r, name = 'result') {
  out.replaceChildren();
  r.results.forEach((res, n) => {
    if (res.columns) {
      const fn = `${name}${r.results.length > 1 ? '_' + (n + 1) : ''}`;
      out.append(
        resultGrid(res.columns, res.rows),
        el('div', { class: 'bar' },
          el('span', { class: 'muted grow' }, `${fmtNum(res.total ?? res.rows.length)} rows` + (res.truncated ? ` (first ${res.rows.length})` : '')),
          el('button', { class: 'link', onclick: () => downloadText(`${fn}.csv`, toCsv(res.columns, res.rows), 'text/csv') }, 'CSV'),
          el('button', { class: 'link', onclick: () => downloadText(`${fn}.json`, JSON.stringify(res.rows.map((rw) => Object.fromEntries(res.columns.map((c, i) => [c, rw[i]]))), null, 2), 'application/json') }, 'JSON'),
          el('button', { class: 'link', onclick: () => downloadText(`${fn}.md`, toMarkdown(res.columns, res.rows), 'text/markdown') }, 'Markdown'),
          el('button', { class: 'link', onclick: () => downloadText(`${fn}.sql`, toSqlInserts(S.table || 'table_name', res.columns, res.rows), 'text/plain') }, 'SQL'))
      );
    } else {
      out.append(el('p', { class: 'ok' },
        `✓ OK · ${res.affectedRows} affected` +
        (res.insertId && res.insertId !== '0' ? ` · insert_id ${res.insertId}` : '') +
        (res.info ? ` · ${res.info}` : '')));
    }
  });
  out.append(el('p', { class: 'muted' }, `${r.results.length} statement(s) · ${r.ms} ms`));
}
