// แท็บแบบ phpMyAdmin ที่เพิ่มเข้ามา
import { S, fontSizes, enc, store, applyPrefs, shared, skinMeta, effectiveTheme } from '../core/state.js';
import { SKINS } from '../core/skins.js';
import { lang } from '../core/i18n.js';
import { el, put, toast, guard } from '../core/dom.js';
import { api, runSql, runSqlMulti, loadDbs } from '../core/api.js';
import { qi, strLit } from '../core/sql-utils.js';
import { renderMain, renderSide, renderTopbar } from '../core/nav.js';
import { dataTable, showResults } from '../components/data-table.js';
import { openChangePasswordModal } from '../components/auth.js';

export const L = (th, en) => (lang() === 'en' ? en : th);
const q = async (sql, db = '') => (await runSql(sql, db)).results[0];
const select = (opts) => el('select', {}, opts.map((o) => el('option', { value: o }, o)));
const input = (placeholder, props = {}) => el('input', { placeholder, ...props });
const btn = (label, fn, cls = '') => el('button', { class: cls, onclick: () => guard(fn) }, label);
const grid = (r) => dataTable(r.columns, r.rows);
const full = () => `${qi(S.db)}.${qi(S.table)}`;
const link = (label, query) => el('a', { class: 'btn', href: '/jsadmin/api/export?' + query, download: '' }, label);

async function serverList(box, key, title, cols) {
  const d = await api('server');
  put(box, el('h2', {}, title), dataTable(cols, d[key]));
}

export const extraViews = {
  s_export(box) {
    const dbs = S.dbs.filter((d) => !['information_schema', 'mysql', 'performance_schema', 'sys'].includes(d.name));
    put(box, el('h2', {}, L('ส่งออก', 'Export')),
      el('p', {}, link(L('ส่งออกทุกฐานข้อมูล (.sql)', 'Export all databases (.sql)'), 'db=*'), ' ', link('.sql.gz', 'db=*&gzip=1')),
      dbs.map((d) => el('p', { class: 'bar' }, el('strong', {}, d.name), link('SQL', 'db=' + enc(d.name)), link('JSON', 'format=json&db=' + enc(d.name)))));
  },
  s_import(box) {
    const area = el('textarea', { rows: 12, style: 'width:100%' });
    const file = input('', { type: 'file', accept: '.sql', onchange: async () => { if (file.files[0]) area.value = await file.files[0].text(); } });
    const out = el('div');
    put(box, el('h2', {}, L('นำเข้า SQL', 'Import SQL')), file, area, btn(L('นำเข้า', 'Import'), async () => {
      if (!area.value.trim()) return;
      showResults(out, await runSqlMulti(area.value, ''));
      await loadDbs(); renderSide(); toast(L('นำเข้าแล้ว', 'Imported'));
    }, 'accent'), out);
  },
  s_settings(box) {
    const row = (label, key, def, opts) => {
      const s = el('select', { id: 'set-' + key }, opts.map(([v, text]) => el('option', { value: v }, text)));
      s.value = store.get(key, shared[key] ?? def);
      s.onchange = () => { store.set(key, s.value); applyPrefs(); renderTopbar(); renderSide(); renderMain(); };
      return [el('label', { for: 'set-' + key }, label), s];
    };
    const mode = row(L('โหมด', 'Mode'), 'theme', 'auto', [['auto', L('ตามระบบ', 'System')], ['light', L('สว่าง', 'Light')], ['dark', L('มืด', 'Dark')]]);
    let note = null;
    if (skinMeta().modes.length === 1) { // ธีมโหมดเดียว: แสดงโหมดที่ใช้จริงและไม่ให้เลือก
      mode[1].value = effectiveTheme();
      mode[1].disabled = true;
      note = el('small', { class: 'muted' }, L('ธีมนี้มีโหมดเดียว', 'This theme has one mode'));
    }
    put(box, el('h2', {}, L('ตั้งค่า', 'Settings')),
      el('div', { class: 'settings-grid' },
        row(L('ธีม', 'Theme'), 'skin', 'macos', SKINS.map((k) => [k.id, L(k.th, k.en)])),
        mode, note,
        row(L('อนิเมชัน', 'Animations'), 'motion', 'full', [['full', L('เต็มรูปแบบ', 'Full')], ['calm', L('นุ่มนวล', 'Calm')], ['off', L('ปิด', 'Off')]]),
        row(L('ภาษา', 'Language'), 'lang', 'th', [['th', 'ไทย'], ['en', 'English']]),
        row(L('ความหนาแน่น', 'Density'), 'density', 'normal', [['normal', L('ปกติ', 'Normal')], ['compact', L('กระชับ', 'Compact')]]),
        row(L('ขนาดตัวอักษร', 'Font size'), 'fontSize', '100', fontSizes.map(v => [v, v + '%'])),
        btn(L('แก้ไขบัญชี DB Studio', 'Edit DB Studio account'), () => openChangePasswordModal(renderTopbar))));
  },
  async s_replication(box) {
    const parts = [
      ['Binary log', "SHOW VARIABLES WHERE Variable_name IN ('log_bin','server_id','binlog_format')"],
      ['Master status', 'SHOW MASTER STATUS'],
      ['Replica status', 'SHOW SLAVE STATUS'],
    ];
    put(box, el('p', { class: 'muted' }, L('แสดงสถานะอย่างเดียว ตารางว่างหมายถึงยังไม่ได้ตั้งค่า replication', 'Read-only. An empty table means replication is not configured.')));
    for (const [title, sql] of parts) box.append(el('h2', {}, title), grid(await q(sql)));
  },
  async s_variables(box) {
    const d = await api('server');
    const out = el('div');
    const filter = input(L('ค้นหาตัวแปร', 'Filter variables'), { type: 'search' });
    const name = input('variable'); const value = input('value');
    const draw = () => put(out, dataTable(['Variable', 'Value'], d.variables.filter((v) => v[0].toLowerCase().includes(filter.value.toLowerCase()))));
    filter.oninput = draw;
    put(box, el('h2', {}, 'Variables'), el('p', { class: 'bar' }, name, value, btn('SET GLOBAL', async () => {
      if (!/^\w+$/.test(name.value)) return toast(L('ชื่อตัวแปรไม่ถูกต้อง', 'Invalid name'));
      const v = /^(-?\d+(\.\d+)?|ON|OFF|DEFAULT)$/i.test(value.value) ? value.value : strLit(value.value);
      await q(`SET GLOBAL ${name.value} = ${v}`);
      toast(L('บันทึกแล้ว (จนกว่าจะรีสตาร์ต)', 'Saved until restart')); renderMain();
    })), filter, out);
    draw();
  },
  s_charsets: (box) => serverList(box, 'charsets', 'Charsets', ['Charset', 'Description', 'Default collation', 'Maxlen']),
  s_engines: (box) => serverList(box, 'engines', 'Engines', ['Engine', 'Support', 'Comment']),
  async s_plugins(box) { put(box, el('h2', {}, 'Plugins'), grid(await q('SHOW PLUGINS'))); },

  async t_search(box) {
    const cols = (await q(`SHOW COLUMNS FROM ${full()}`)).rows.map((r) => r[0]);
    const all = L('ทุกคอลัมน์', 'All columns');
    const col = select([all, ...cols]); const op = select(['LIKE', '=', '!=', '>', '<']);
    const value = input(L('คำค้น', 'Value')); const out = el('div');
    const run = async () => {
      const v = strLit(op.value === 'LIKE' ? `%${value.value}%` : value.value);
      const where = (col.value === all ? cols : [col.value]).map((c) => `${qi(c)} ${op.value} ${v}`).join(' OR ');
      showResults(out, await runSql(`SELECT * FROM ${full()} WHERE ${where} LIMIT 500`, S.db), 'search');
    };
    value.onkeydown = (e) => { if (e.key === 'Enter') guard(run); };
    put(box, el('p', { class: 'bar' }, col, op, value, btn(L('ค้นหา', 'Search'), run, 'accent')), out);
  },
  async t_priv(box) {
    const where = `TABLE_SCHEMA=${strLit(S.db)}`;
    const list = await q(`SELECT GRANTEE, 'global' Level, PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES WHERE PRIVILEGE_TYPE<>'USAGE'
      UNION ALL SELECT GRANTEE, 'database', PRIVILEGE_TYPE FROM information_schema.SCHEMA_PRIVILEGES WHERE ${where}
      UNION ALL SELECT GRANTEE, 'table', PRIVILEGE_TYPE FROM information_schema.TABLE_PRIVILEGES WHERE ${where} AND TABLE_NAME=${strLit(S.table)}`);
    const user = input('user'); const host = input('host', { value: 'localhost' });
    const priv = select(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALTER', 'DROP', 'ALL PRIVILEGES']);
    const change = (verb, prep) => async () => {
      if (!user.value || user.value === 'root') return toast(L('ระบุผู้ใช้ที่ไม่ใช่ root', 'Enter a non-root user'));
      await q(`${verb} ${priv.value} ON ${full()} ${prep} ${strLit(user.value)}@${strLit(host.value)}`);
      renderMain();
    };
    put(box, el('p', { class: 'bar' }, user, host, priv, btn('Grant', change('GRANT', 'TO'), 'accent'), btn('Revoke', change('REVOKE', 'FROM'))), grid(list));
  },
  async t_trig(box) {
    const r = await q(`SELECT TRIGGER_NAME, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA=${strLit(S.db)} AND EVENT_OBJECT_TABLE=${strLit(S.table)}`);
    const name = input('trigger_name'); const timing = select(['BEFORE', 'AFTER']); const event = select(['INSERT', 'UPDATE', 'DELETE']);
    const body = el('textarea', { rows: 6, style: 'width:100%', placeholder: 'BEGIN\n  SET NEW.col = ...;\nEND' });
    put(box, grid(r),
      r.rows.map((t) => btn(`${L('ลบ', 'Drop')} ${t[0]}`, async () => {
        if (!confirm(`DROP TRIGGER ${t[0]}?`)) return;
        await q(`DROP TRIGGER ${qi(S.db)}.${qi(t[0])}`, S.db); renderMain();
      })),
      el('h2', {}, L('สร้าง Trigger', 'New trigger')), el('p', { class: 'bar' }, name, timing, event), body,
      btn(L('สร้าง', 'Create'), async () => {
        await q(`CREATE TRIGGER ${qi(name.value)} ${timing.value} ${event.value} ON ${qi(S.table)} FOR EACH ROW ${body.value}`, S.db);
        renderMain();
      }, 'accent'));
  },
  async t_track(box) {
    const rows = await api(`history?db=${enc(S.db)}&table=${enc(S.table)}`);
    put(box, el('p', { class: 'muted' }, L('บันทึกเฉพาะการแก้ไขที่ทำผ่าน DB Admin นับจากเวอร์ชันนี้', 'Only changes made through DB Admin from this version on.')),
      dataTable([L('เวลา', 'Time'), L('การทำงาน', 'Action'), L('รายละเอียด', 'Detail')], rows.map((r) => [new Date(r.time).toLocaleString(), r.action, r.detail])));
  },
};
