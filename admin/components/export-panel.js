import { S } from '../core/state.js';
import { el, guard, downloadText } from '../core/dom.js';
import { runSql } from '../core/api.js';
import { qi, toHtmlTable, toMarkdown, toPhpArray, toSqlUpdates, toYaml } from '../core/sql-utils.js';

export function exportPanel(single) {
  const tables = S.tables.filter((tb) => tb.type === 'table');
  const checks = single ? [] : tables.map((tb) => ({ name: tb.name, cb: el('input', { type: 'checkbox', checked: true }) }));
  const fmt = el('select', {}, [['sql', 'SQL'], ['csv', 'CSV'], ['json', 'JSON'], ['xml', 'XML']].map(([v, l]) => el('option', { value: v }, l)));
  const content = el('select', {}, [['both', 'Structure + Data'], ['structure', 'Structure Only'], ['data', 'Data Only']].map(([v, l]) => el('option', { value: v }, l)));
  const drop = el('input', { type: 'checkbox', checked: true });
  const gz = el('input', { type: 'checkbox' });
  const link = el('a', { class: 'btn primary', href: '#' }, 'Download (Server Export)');
  const note = el('p', { class: 'muted' });

  const update = () => {
    const q = new URLSearchParams({ db: S.db, format: fmt.value });
    if (single) {
      q.set('table', single);
    } else {
      const sel = checks.filter((c) => c.cb.checked).map((c) => c.name);
      if (sel.length !== checks.length) q.set('tables', sel.join(','));
      if (!sel.length) { note.textContent = 'Select at least 1 table'; link.removeAttribute('href'); return; }
      if (fmt.value === 'csv' && sel.length !== 1) { note.textContent = 'Select 1 table for CSV'; link.removeAttribute('href'); return; }
    }
    q.set('content', content.value);
    q.set('drop', drop.checked ? '1' : '0');
    q.set('gzip', gz.checked ? '1' : '0');
    note.textContent = '';
    link.setAttribute('href', '/jsadmin/api/export?' + q);
  };

  [fmt, content, drop, gz, ...checks.map((c) => c.cb)].forEach((x) => x.addEventListener('change', update));
  fmt.addEventListener('change', () => {
    const sqlOnly = fmt.value === 'sql';
    content.disabled = !sqlOnly;
    drop.disabled = !sqlOnly;
  });
  update();

  const extra = single ? [
    el('h2', {}, 'Extra Formats (max 20,000 rows)'),
    el('div', { class: 'bar' },
      [
        ['md', 'Markdown (.md)', toMarkdown],
        ['php', 'PHP Array (.php)', (c, r) => toPhpArray(single, c, r)],
        ['html', 'HTML Table (.html)', (c, r) => toHtmlTable(single, c, r)],
        ['yaml', 'YAML (.yml)', toYaml],
        ['upd', 'SQL UPDATE (.sql)', (c, r) => toSqlUpdates(single, c, r)],
      ].map(([ext, lbl, fn]) => el('button', {
        onclick: () => guard(async () => {
          const r = await runSql(`SELECT * FROM ${qi(single)} LIMIT 20000`, S.db, 20000);
          const res = r.results[0];
          downloadText(`${single}.${ext === 'upd' ? 'sql' : ext}`, fn(res.columns, res.rows));
        }),
      }, lbl))),
  ] : null;

  return el('div', {},
    single ? null : [
      el('h2', {}, 'Select Tables'),
      el('div', { class: 'bar' },
        el('button', { class: 'link', onclick: () => { checks.forEach((c) => { c.cb.checked = true; }); update(); } }, 'All'),
        el('button', { class: 'link', onclick: () => { checks.forEach((c) => { c.cb.checked = false; }); update(); } }, 'None')),
      el('div', { class: 'privs' }, checks.map((c) => el('label', {}, c.cb, ' ' + c.name))),
    ],
    el('div', { class: 'bar' }, fmt, content, el('label', {}, drop, ' DROP TABLE'), el('label', {}, gz, ' .gz')),
    el('div', { class: 'bar' }, link),
    note,
    extra
  );
}