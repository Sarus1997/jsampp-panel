import {el} from '../core/dom.js';
import {lang} from '../core/i18n.js';
import {SKINS} from '../core/skins.js';
import {setSkin,setTheme,themePreference,skinMeta,effectiveTheme,applyPrefs} from '../core/state.js';

export function themePicker(onChange=()=>{}){
 const th=lang()==='th';
 const choices=SKINS.map(s=>el('button',{type:'button',title:th?s.dth:s.den,
   onclick:()=>{setSkin(s.id);refresh();onChange()}},
   el('i',{'aria-hidden':'true'}),s.id==="paper"?"Paper":th?s.th:s.en));
 const modes=[['light','สว่าง','Light'],['dark','มืด','Dark'],['auto','ระบบ','System']];
 const buttons=modes.map(([mode,label,en])=>el('button',{type:'button',
   onclick:()=>{setTheme(mode);refresh();onChange()}},th?label:en));
 const panel=el('div',{class:'theme-picker'},
   el('div',{class:'theme-modes',role:'group','aria-label':th?'โหมดสี':'Color mode'},buttons),
   el('div',{class:'theme-grid',role:'group','aria-label':th?'ธีม':'Theme'},choices));
 function refresh(){
   buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(themePreference()===modes[i][0])));
   choices.forEach((b,i)=>{
     const s=SKINS[i],palette=s.swatch[effectiveTheme()]||s.swatch[s.modes[0]];
     b.style.setProperty('--sample',palette[2]);
     b.style.setProperty('--base',palette[0]);
     b.setAttribute('aria-pressed',String(s.id===skinMeta().id));
   });
 }
 refresh();
 panel.refreshTheme=refresh;
 return {panel,refresh};
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{
 if(themePreference()==='auto'){applyPrefs();document.querySelectorAll('.theme-picker').forEach(p=>p.refreshTheme())}
});
