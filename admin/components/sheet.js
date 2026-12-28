// Adapted from DB Studio's desktop sheet. All operations here are client-side.
import { el, toast } from '../core/dom.js';
const L = (th,en) => globalThis.document?.documentElement.lang === 'th' ? th : en;

export function toTSV(rows) {
  return rows.map(row => row.map(value => {
    if (value !== null && typeof value === 'object') throw Error(L('ไม่รองรับการคัดลอกไฟล์ไบนารี','Cannot copy binary cells'));
    const s = String(value ?? '');
    return /[\n\r\t"]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
  }).join('\t')).join('\r\n');
}

export function summarize(rows) {
  let sum=0, min=Infinity, max=-Infinity, count=0;
  for (const row of rows) for (const value of row) {
    if (typeof value !== 'number' && typeof value !== 'string') continue;
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value).trim())) continue;
    const n=Number(value);
    if (!Number.isFinite(n)) continue;
    sum+=n; min=Math.min(min,n); max=Math.max(max,n); count++;
  }
  return count ? {count,sum,avg:sum/count,min,max} : null;
}

export function sheet(grid, cols, rows, editable) {
  if (!rows.length || !cols.length) return grid;
  const cells=Array.from(grid.querySelectorAll('tbody tr'),r=>[...r.querySelectorAll('td:not(.act)')]);
  const hint=L('ลากเลือกเซลล์ หรือใช้ Shift + ลูกศร · Ctrl+C เพื่อคัดลอก','Drag or Shift + arrows to select · Ctrl+C to copy');
  const total=el('span',{role:'status',class:'grow'},hint);
  const copy=el('button',{class:'sm',disabled:true,onclick:async()=>{
    try {
      await navigator.clipboard.writeText(toTSV(selected()));
      toast(L('คัดลอกแล้ว','Copied'));
    } catch(e) { toast(e.message,true); }
  }},L('คัดลอกช่วง','Copy range'));
  grid.classList.add('sheet');
  grid.tabIndex=0;
  grid.setAttribute('aria-label',hint);
  let anchor, focus, range;
  const selected=()=>rows.slice(range.top,range.bottom+1).map(row=>row.slice(range.left,range.right+1));
  const cell=e=>e.target.closest('td:not(.act)');
  const ignore=e=>e.target.closest('input,textarea,button,a,select,[contenteditable]');
  const position=td=>[td.parentElement.sectionRowIndex,td.cellIndex-td.parentElement.cells.length+cols.length];
  function clear() {
    grid.querySelectorAll('.range,.cursor').forEach(td=>td.classList.remove('range','cursor'));
    copy.disabled=true; total.textContent=hint;
    anchor=focus=range=null;
  }
  function select(r,c,extend=false) {
    if (!cells[r]?.[c]) return;
    const origin=extend && anchor ? anchor : [r,c];
    clear();
    anchor=origin; focus=[r,c];
    const top=Math.min(anchor[0],r),left=Math.min(anchor[1],c);
    const bottom=Math.max(anchor[0],r),right=Math.max(anchor[1],c);
    range={top,left,bottom,right};
    for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) cells[y][x].classList.add('range');
    cells[r][c].classList.add('cursor');
    const values=selected(), stats=summarize(values);
    const fmt=n=>Number(n.toPrecision(12));
    total.textContent=(bottom-top+1)+' × '+(right-left+1)+L(' เซลล์',' cells')+
      (stats?'   ·   SUM '+fmt(stats.sum)+'   AVG '+fmt(stats.avg)+'   MIN '+stats.min+'   MAX '+stats.max:'');
    copy.disabled=false;
    grid.focus({preventScroll:true});
  }
  grid.addEventListener('mousedown',e=>{
    if(e.button!==0||ignore(e)||!cell(e)) return;
    e.preventDefault(); select(...position(cell(e)),e.shiftKey);
  });
  grid.addEventListener('mouseover',e=>{
    if(e.buttons===1&&anchor&&cell(e)&&!ignore(e)) select(...position(cell(e)),true);
  });
  grid.addEventListener('keydown',e=>{
    if(ignore(e)) return;
    if(e.key==='Escape') return clear();
    if(editable && focus && (e.key==='Enter'||e.key==='F2')) {
      e.preventDefault();
      cells[focus[0]][focus[1]].dispatchEvent(new MouseEvent('dblclick'));
      return;
    }
    const delta={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[e.key];
    if(!delta) return;
    e.preventDefault();
    if(!focus) select(0,0);
    else select(focus[0]+delta[0],focus[1]+delta[1],e.shiftKey);
    cells[focus[0]][focus[1]].scrollIntoView({block:'nearest',inline:'nearest'});
  });
  grid.addEventListener('copy',e=>{
    if(!range||ignore(e)) return;
    e.preventDefault();
    try { e.clipboardData.setData('text/plain',toTSV(selected())); }
    catch(err) { toast(err.message,true); }
  });
  return el('div',{class:'sheet-wrap'},grid,el('div',{class:'sheet-summary'},total,copy));
}
