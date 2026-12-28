import { S } from '../core/state.js';
import { el } from '../core/dom.js';
import { lang } from '../core/i18n.js';

const prefix = 'jsadmin.sqlTabs.';
const memory = new Map();
const L = (th,en) => lang() === 'th' ? th : en;

export function clearSqlTabs() {
  memory.clear();
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage can be disabled. */ }
}

export function mountSqlTabs(box, initial, createEditor) {
  const key = prefix + JSON.stringify([S.auth.username,S.db,S.table]);
  let data = memory.get(key);
  try { data ??= JSON.parse(sessionStorage.getItem(key)); } catch {}
  if (!Array.isArray(data?.texts) || !data.texts.length || !data.texts.every(v => typeof v === 'string')) {
    data = { texts: [], active: 0 };
  }
  if (!data.texts.length || S.draft != null) data.active = data.texts.push(initial)-1;
  S.draft = null;
  let active = Number.isInteger(data.active) && data.active in data.texts ? data.active : 0;
  const tabs = data.texts.map((text,i) => ({ text, id:i+1 }));
  let next = tabs.length+1;
  const bar = el('div',{class:'query-strip'});
  const status = el('small',{class:'muted', role:'status'});
  const body = el('div',{class:'query-body'});
  box.append(el('div',{class:'query-head'},bar,status),body);

  function save() {
    if (!box.isConnected || !S.auth.authenticated) return;
    const state = { active, texts:tabs.map(t => t.text) };
    memory.set(key,state);
    try {
      sessionStorage.setItem(key,JSON.stringify(state));
      status.textContent = L('บันทึกในแท็บเบราว์เซอร์นี้แล้ว','Saved in this browser tab');
    } catch {
      status.textContent = L('เก็บชั่วคราว รีโหลดแล้วอาจหาย','In memory only · reload may lose edits');
    }
  }
  function select(index, focus=true) {
    active = index;
    const current = tabs[index];
    if (!current.panel) {
      current.panel = el('div',{class:'query-panel'});
      body.append(current.panel);
      createEditor(current.panel,current.text, value => {
        if (current.text !== value) { current.text = value; save(); }
      });
    }
    bar.replaceChildren();
    tabs.forEach((tab,i) => {
      if (tab.panel) tab.panel.hidden = i !== index;
      const name = 'SQL ' + tab.id;
      bar.append(el('div',{class:'query-item'+(i===index?' selected':'')},
        el('button',{'aria-pressed':String(i===index),onclick:()=>select(i)},name),
        el('button',{'aria-label':L('ปิด ','Close ')+name,onclick:()=>{
          if (tab.text.trim() && !confirm(L('ปิดและลบร่าง ','Close and discard ')+name+'?')) return;
          tab.panel?.remove();
          tabs.splice(i,1);
          if (!tabs.length) tabs.push({text:'',id:next++});
          select(i < active ? active-1 : Math.min(active,tabs.length-1));
        }},'×')));
    });
    bar.append(el('button',{class:'query-add',title:L('เปิดแท็บ SQL','New query'),onclick:()=>{
      tabs.push({text:'',id:next++});
      select(tabs.length-1);
    }},'+ SQL'));
    bar.querySelector('.selected').scrollIntoView({block:'nearest',inline:'nearest'});
    if (focus) current.panel.querySelector('textarea').focus({preventScroll:true});
    save();
  }
  select(active,false);
}
