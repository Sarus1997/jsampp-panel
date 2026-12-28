// DB Studio column layout, scoped to the local MariaDB database and table.
import { el, dialog } from '../core/dom.js';
import { store } from '../core/state.js';

export function layout(b,db,table,names) {
  const key='columns.'+JSON.stringify([db,table]);
  const L=(th,en)=>document.documentElement.lang==='th'?th:en;
  const valid=list=>Array.isArray(list)?list.filter(x=>names.includes(x)):[];
  const saved=store.get(key,{});
  const widths=Object.assign(Object.create(null),saved.widths);
  let order=[...new Set([...valid(saved.order),...names])];
  let frozen=names.includes(saved.frozen)?saved.frozen:null;
  if(b.layout!==key) {
    b.layout=key;
    b.hiddenCols=valid(saved.hidden);
  }
  if(names.every(n=>b.hiddenCols.includes(n))) b.hiddenCols=[];
  const save=()=>store.set(key,{widths,order,frozen,hidden:b.hiddenCols});
  const visible=()=>[...new Set([frozen,...order])].filter(n=>n!==null&&!b.hiddenCols.includes(n));
  function decorate(grid,cols,reload) {
    let moving=null;
    const headers=grid.querySelectorAll('thead th:not(.act)');
    const rows=Array.from(grid.querySelectorAll('tbody tr'));
    headers.forEach((h,i)=>{
      const col=cols[i];
      h.title=L('ลากเพื่อย้าย · คลิกขวาเพื่อตรึงหรือคืนค่า','Drag to move · Right-click to freeze or reset');
      const cells=[h,...rows.map(r=>r.cells[h.cellIndex])];
      function width(n) {
        n=Math.min(1400,Math.max(68,Math.round(n)));
        for(const c of cells) {
          c.style.width=c.style.minWidth=c.style.maxWidth=n+'px';
        }
        widths[col]=n;
      }
      if(Number.isFinite(widths[col])) width(widths[col]);
      if(col===frozen) cells.forEach(c=>c.classList.add('frozen'));
      h.draggable=col!==frozen;
      h.ondragstart=e=>{moving=col;e.dataTransfer.setData('text/plain',col)};
      h.ondragend=()=>{moving=null};
      h.ondragover=e=>{if(moving!==null&&col!==frozen)e.preventDefault()};
      h.ondrop=e=>{
        e.preventDefault();
        if(moving===null||moving===col||col===frozen)return;
        const pos=order.indexOf(col);
        order.splice(order.indexOf(moving),1);
        order.splice(pos,0,moving);moving=null;
        save();reload();
      };
      h.oncontextmenu=e=>{
        e.preventDefault();
        const dlg=dialog(col,el('div',{class:'bar'},
          el('button',{onclick:()=>{frozen=col===frozen?null:col;save();dlg.close();reload()}},
            col===frozen?L('เลิกตรึง','Unfreeze'):L('ตรึงคอลัมน์','Freeze column')),
          el('button',{onclick:()=>{store.set(key,{});b.hiddenCols=[];dlg.close();reload()}},
            L('คืนค่าเค้าโครง','Reset layout'))));
      };
      const grip=el('span',{class:'col-grip',title:L('ลากเพื่อปรับความกว้าง','Drag to resize')});
      h.append(grip);
      let start,w;
      grip.onpointerdown=e=>{
        e.preventDefault();h.draggable=false;grip.setPointerCapture(e.pointerId);
        start=e.clientX;w=h.offsetWidth;
      };
      grip.onpointermove=e=>{if(grip.hasPointerCapture(e.pointerId))width(w+e.clientX-start)};
      grip.onlostpointercapture=()=>{save();h.draggable=col!==frozen};
    });
    const needle=b.q.trim().toLowerCase();
    if(needle) for(const td of grid.querySelectorAll('tbody td:not(.act)')) {
      const text=td.firstChild;
      if(text?.nodeType!==3)continue;
      const value=text.data,at=value.toLowerCase().indexOf(needle);
      if(at>=0)text.replaceWith(value.slice(0,at),el('mark',{},value.slice(at,at+needle.length)),value.slice(at+needle.length));
    }
  }
  return {visible,save,decorate};
}
