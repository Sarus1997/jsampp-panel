import { el, icon } from '../core/dom.js';
import { lang, t } from '../core/i18n.js';
import { LENGTH_DEFAULTS, TYPES } from '../core/constants.js';

const L = (th, en) => lang() === 'th' ? th : en;
const integer = type => /^(TINYINT|SMALLINT|MEDIUMINT|INT|BIGINT)$/.test(type);
const text = type => /CHAR|TEXT|ENUM|SET/.test(type);
const numeric = type => integer(type) || ['DECIMAL', 'FLOAT', 'DOUBLE'].includes(type);

export function columnDesigner(rows, collations) {
  const nullHelp = L('เลือกเพื่ออนุญาตให้เก็บค่า NULL', 'Check to allow NULL values');
  const aiHelp = L('เพิ่มเลขอัตโนมัติ (AUTO_INCREMENT)', 'Generate a number automatically (AUTO_INCREMENT)');
  const titles = ['#', 'Name', 'Type', 'Length / Values', 'Default', 'Collation', 'Attributes', 'Null', 'Index', 'A_I', 'Comments', L('ย้ายไป', 'Move to'), ''];
  const hints = { 3: L('เช่น 255 หรือ 10,2', 'For example 255 or 10,2'), 7: nullHelp, 9: aiHelp };
  const body = el('tbody');
  const count = el('span', { class: 'column-count' });
  const viewport = el('div', { class: 'column-viewport', tabindex: 0, role: 'region', 'aria-label': L('คอลัมน์', 'Columns') },
    el('table', { class: 'column-grid' },
      el('thead', {}, el('tr', {}, titles.map((title, i) =>
        el('th', { scope: 'col', title: hints[i], 'aria-label': title || t('delete') }, title)))),
      body));

  function draw(focus) {
    count.textContent = rows.length;
    body.replaceChildren(...rows.map((row, i) => {
      const a11y = (column, title = hints[column] || titles[column]) =>
        ({ 'aria-label': (title || t('delete')) + ' · ' + (i + 1), title });
      const input = (key, column, placeholder) => el('input', {
        ...a11y(column), value: row[key], placeholder,
        oninput: e => { row[key] = e.target.value; },
      });
      const select = (key, column, values, change) => el('select', {
        ...a11y(column), value: row[key],
        onchange: e => { row[key] = e.target.value; change?.(); },
      }, values.map(v => el('option', { value: Array.isArray(v) ? v[0] : v }, Array.isArray(v) ? v[1] : v)));
      const name = input('name', 1, L('ชื่อคอลัมน์', 'Column name'));
      const length = input('len', 3, '—');
      const value = input('def', 4, L('ระบุค่า', 'Value'));
      const mode = select('defMode', 4, [['NONE', 'None'], ['USER', 'Custom'], 'NULL', 'CURRENT_TIMESTAMP'], () => {
        if (row.defMode === 'NULL') row.nn = false;
        sync();
        if (!value.hidden) value.focus();
      });
      const coll = select('collation', 5, [['', L('ตามตาราง', 'Inherit')], ...collations]);
      const attr = select('attr', 6, [['', '—'], 'UNSIGNED', 'ZEROFILL', 'UNSIGNED ZEROFILL', 'ON UPDATE CURRENT_TIMESTAMP']);
      const index = select('index', 8, [['', '—'], 'PRIMARY', 'UNIQUE', 'INDEX', 'FULLTEXT'], () => {
        if (row.ai && !row.index) { row.ai = false; draw(); return; }
        sync();
      });
      const nullable = el('input', { ...a11y(7), type: 'checkbox', onchange: e => {
        row.nn = !e.target.checked;
        sync();
      } });
      const auto = el('input', { ...a11y(9), type: 'checkbox', onchange: e => {
        row.ai = e.target.checked;
        if (row.ai && !row.index) row.index = rows.some(r => r.index === 'PRIMARY') ? 'UNIQUE' : 'PRIMARY';
        sync();
        for (const cb of body.querySelectorAll('.auto-cell input')) {
          const r = rows[cb.closest('tr').sectionRowIndex];
          cb.disabled = !integer(r.type) || rows.some(other => other !== r && other.ai);
        }
      } });
      const type = select('type', 2, TYPES, () => {
        row.len = LENGTH_DEFAULTS[row.type] || '';
        length.value = row.len;
        if (!integer(row.type) && row.ai) { row.ai = false; draw(); return; }
        sync();
      });
      function sync() {
        if (!text(row.type)) row.collation = '';
        coll.disabled = !text(row.type);
        coll.value = row.collation;
        const time = ['DATETIME', 'TIMESTAMP'].includes(row.type);
        for (const opt of attr.options) {
          opt.disabled = !!opt.value && (opt.value.startsWith('ON UPDATE') ? !time : !numeric(row.type));
        }
        if (attr.selectedOptions[0]?.disabled) row.attr = '';
        attr.value = row.attr;
        const required = row.index === 'PRIMARY' || row.ai;
        if (required) row.nn = true;
        nullable.disabled = required;
        nullable.checked = !row.nn;
        auto.checked = row.ai;
        auto.disabled = !integer(row.type) || rows.some(other => other !== row && other.ai);
        index.value = row.index;
        if (row.ai || (row.defMode === 'NULL' && row.nn)) row.defMode = 'NONE';
        mode.querySelector('[value="NULL"]').disabled = required;
        mode.disabled = row.ai;
        mode.value = row.defMode;
        value.hidden = row.defMode !== 'USER';
      }
      sync();
      const move = el('select', { ...a11y(11), value: i, disabled: rows.length === 1,
        onchange: e => {
          rows.splice(i, 1);
          rows.splice(Number(e.target.value), 0, row);
          draw();
        },
      }, rows.map((_, n) => el('option', { value: n }, '#' + (n + 1))));
      const remove = el('button', { ...a11y(12, t('delete')), type: 'button', class: 'column-remove',
        disabled: rows.length === 1, onclick: () => { rows.splice(i, 1); draw(); },
      }, '×');
      const cell = (control, cls) => el('td', { class: cls }, control);
      return el('tr', {},
        cell(i + 1), cell(name), cell(type), cell(length), cell(el('div', { class: 'default-pair' }, mode, value)),
        cell(coll), cell(attr), cell(nullable), cell(index), cell(auto, 'auto-cell'), cell(input('comment', 10, '—')),
        cell(move), cell(remove));
    }));
    if (focus) {
      viewport.scrollLeft = 0;
      body.lastElementChild.querySelector('input').focus();
    }
  }
  draw();
  const add = el('button', { type: 'button', class: 'sm', onclick: () => {
    rows.push({ name: '', type: 'VARCHAR', len: '255', attr: '', nn: false, ai: false, index: '', defMode: 'NONE', def: '', collation: '', comment: '' });
    draw(true);
  } }, icon('plus', 14), ' ', L('เพิ่มคอลัมน์', 'Add column'));
  return el('section', { class: 'column-designer' },
    el('div', { class: 'column-heading' }, icon('table', 16), el('strong', {}, L('คอลัมน์', 'Columns')), count, add),
    viewport,
    el('div', { class: 'column-key' },
      el('span', {}, el('b', {}, 'Null'), L(' อนุญาตให้เก็บค่า NULL', ' Allow NULL values')),
      el('span', {}, el('b', {}, 'A_I'), L(' เพิ่มเลขอัตโนมัติ', ' Auto increment'))));
}
