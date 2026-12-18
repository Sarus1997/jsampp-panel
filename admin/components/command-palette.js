import { S, go } from '../core/state.js';
import { t } from '../core/i18n.js';
import { el, dialog } from '../core/dom.js';
import { goTab } from '../core/nav.js';
import { store } from '../core/state.js';

export async function openCommandPalette() {
  const items = [
    { label: `${t('server')} — ${t('tab_databases')}`, kind: t('server'), act: () => goTab(null, null, 'databases') },
    { label: `${t('server')} — ${t('tab_monitor')}`, kind: t('server'), act: () => goTab(null, null, 'monitor') },
    { label: `${t('server')} — ${t('tab_status')}`, kind: t('server'), act: () => goTab(null, null, 'status') },
    { label: `${t('server')} — ${t('tab_users')}`, kind: t('server'), act: () => goTab(null, null, 'users') },
    { label: 'SQL Studio', kind: 'SQL', act: () => goTab(S.db, S.table, 'sql') },
  ];
  S.dbs.forEach((d) => items.push({ label: d.name, kind: d.system ? 'System DB' : 'DB', act: () => go(d.name) }));
  S.tables.forEach((tb) => items.push({ label: `${S.db}.${tb.name}`, kind: tb.type, act: () => go(S.db, tb.name) }));
  store.get('recent', []).forEach((r) => {
    if (r.db !== S.db) items.push({ label: `${r.db}.${r.table}`, kind: t('side_recent'), act: () => go(r.db, r.table) });
  });

  const inp = el('input', { placeholder: t('cmd_ph'), style: 'width:100%' });
  const ul = el('ul', { class: 'cmd-list' });
  let shown = [], active = 0;
  const dlg = dialog(t('cmd_title'), el('div', {}, inp, ul));

  const draw = () => {
    const q = inp.value.toLowerCase().trim();
    shown = items.filter((x) => !q || x.label.toLowerCase().includes(q) || x.kind.toLowerCase().includes(q)).slice(0, 20);
    if (active >= shown.length) active = 0;
    ul.replaceChildren(...shown.map((x, i) => el(
      'li',
      { class: i === active ? 'on' : '', onclick: () => { dlg.close(); x.act(); } },
      x.label,
      el('span', { class: 'badge' }, x.kind)
    )));
  };

  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + Math.max(1, shown.length)) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'Enter' && shown[active]) { e.preventDefault(); dlg.close(); shown[active].act(); }
  });
  draw();
  setTimeout(() => inp.focus(), 20);
}