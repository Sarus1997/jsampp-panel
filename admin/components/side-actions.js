import { S, store } from '../core/state.js';
import { el, toast } from '../core/dom.js';
import { lang } from '../core/i18n.js';
import { goTab } from '../core/nav.js';

const L = (th,en) => lang() === 'th' ? th : en;
const key = () => 'favorites.' + S.auth.username;

export function sidebarToggle() {
  const app = document.querySelector('.app');
  const button = el('button', {class:'sm side-switch', 'aria-controls':'side'}, '☰');
  function update(hidden) {
    app.classList.toggle('side-hidden', hidden);
    button.setAttribute('aria-expanded', String(!hidden));
    button.title = hidden ? L('แสดงแถบข้าง','Show sidebar') : L('ซ่อนแถบข้าง','Hide sidebar');
    button.setAttribute('aria-label', button.title);
  }
  update(store.get('side_hidden', false) === true);
  button.onclick = () => {
    const hidden = !app.classList.contains('side-hidden');
    update(hidden);
    store.set('side_hidden', hidden);
  };
  return button;
}

export function favorites() {
  const items = store.get(key(), []);
  return Array.isArray(items) ? items.filter(x => x && typeof x.db === 'string' &&
    (x.table === null || typeof x.table === 'string')) : [];
}

export function objectActions(db, table, refresh) {
  return {
    title: (table || db) + ' · ' + L('คลิกขวาเพื่อดูเมนู','Right-click for actions'),
    oncontextmenu(e) {
      e.preventDefault();
      const link = e.currentTarget;
      const items = favorites();
      const same = x => x.db === db && x.table === table;
      const pinned = items.some(same);
      const menu = el('div', {class:'object-menu', popover:'auto'},
        el('strong', {}, table ? db + '.' + table : db));
      function action(label, fn) {
        menu.append(el('button', {onclick: () => { menu.hidePopover(); fn(); }}, label));
      }
      action(pinned ? L('★ เอาออกจากรายการโปรด','★ Remove favorite') : L('☆ เพิ่มในรายการโปรด','☆ Add favorite'), () => {
        store.set(key(), pinned ? items.filter(x => !same(x)) : [...items,{db,table}]);
        refresh();
      });
      action(table ? L('ดูข้อมูล','Browse') : L('ดูตาราง','Tables'), () => goTab(db,table,table?'browse':'tables'));
      if (table) action(L('โครงสร้าง','Structure'), () => goTab(db,table,'structure'));
      action('SQL Studio', () => goTab(db,table,'sql'));
      action(table ? L('ส่งออก','Export') : L('นำเข้า / ส่งออก','Import / Export'), () => goTab(db,table,table?'export':'io'));
      action(L('คัดลอกชื่อ','Copy name'), async () => {
        try { await navigator.clipboard.writeText(table || db); toast(L('คัดลอกแล้ว','Copied')); }
        catch { toast(L('คัดลอกไม่ได้','Copy failed'),true); }
      });
      menu.ontoggle = () => { if (!menu.matches(':popover-open')) menu.remove(); };
      document.querySelector('.app').append(menu);
      menu.showPopover();
      const rect = link.getBoundingClientRect();
      menu.style.left = Math.max(4, Math.min(e.clientX || rect.left, innerWidth-menu.offsetWidth-6))+'px';
      menu.style.top = Math.max(4, Math.min(e.clientY || rect.bottom, innerHeight-menu.offsetHeight-6))+'px';
      menu.querySelector('button').focus({preventScroll:true});
    }
  };
}
