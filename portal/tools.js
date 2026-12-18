'use strict';
let toolData=null,toolTab='runtime',toolBusy=false;
const tabs=[['runtime','Node.js'],['backup','Backups'],['https','Local HTTPS'],['plugins','Plugins']];
function toolNotice(s){$('tool-notice').textContent=s;}
function toolSection(title,detail){const s=node('section',undefined,'config-group');s.append(node('h3',title),node('p',detail,'hint'));$('tools-content').append(s);return s;}
function toolBtn(parent,label,fn,style='button'){const b=button(label,async()=>{if(toolBusy)return;toolBusy=true;toolNotice('กำลังดำเนินการ…');try{await fn();toolNotice('สำเร็จ');}catch(e){toolNotice(e.message);}finally{toolBusy=false;}},style);parent.append(b);return b;}
async function loadTools(draw=true){toolData=await api('tools');window.workspaceHttps=toolData.https;const dl=$('node-versions');dl.replaceChildren(...['auto','system',...toolData.runtimes.installed].map(v=>{const o=node('option');o.value=v;return o;}));if(draw)drawTools();render();}
function drawTools(){if(!toolData)return;const data=toolData;$('tools-tabs').replaceChildren(...tabs.map(([id,label])=>button(label,()=>{if(!toolBusy){toolTab=id;drawTools();}},'button '+(id===toolTab?'selected':''))));$('tools-content').replaceChildren();
 if(toolTab==='runtime'){
   const host=node('section');
   $('tools-content').append(host);
   const manager=window.createRuntimeManager(host,{
     status:async()=>toolData.runtimes,
     check:async force=>{
       const result=await api('releases'+(force?'?force=1':''));
       await loadTools(false);
       return result.releases;
     },
     manage:async(action,version)=>{
       await api('tools/runtime-'+action,{version});
       await loadTools(false);
       return toolData.runtimes;
     }
   });
   manager.refresh();
   manager.check();
 }
 if(toolTab==='backup'){const b=data.backup,c=b.config,s=toolSection('Automatic Backup Scheduler','สำรอง MariaDB แบบ SQL + gzip ขณะฐานข้อมูลเปิดอยู่ • ทำงานเมื่อแอปเปิดเท่านั้น • เก็บไฟล์ตามจำนวนที่กำหนด');const enabled=check(s,'เปิดการสำรองอัตโนมัติ',c.enabled),db=field(s,'Database names (คั่นด้วย comma)',c.databases.join(', ')),interval=field(s,'ทุกกี่ชั่วโมง',c.intervalHours,'number'),retain=field(s,'จำนวนไฟล์ที่เก็บ',c.retain,'number');s.append(node('p','ล่าสุด: '+(c.lastSuccess?new Date(c.lastSuccess).toLocaleString():'—')),node('p',c.lastError||'','hint'));const save=()=>api('tools/backup-config',{enabled:enabled.checked,databases:db.value.split(',').map(x=>x.trim()).filter(Boolean),intervalHours:Number(interval.value),retain:Number(retain.value)});toolBtn(s,'บันทึกตารางสำรอง',async()=>{await save();await loadTools();},'primary');toolBtn(s,'สำรองตอนนี้',async()=>{await save();await api('tools/backup-run',{});await loadTools();});const list=toolSection('Backup history','ไฟล์อยู่ใน mariadb/backups/scheduled ของ data root');for(const f of b.files)list.append(node('p',f.name+' · '+Math.ceil(f.size/1024)+' KB','service-row'));}
 if(toolTab==='https'){const h=data.https,s=toolSection('Local HTTPS','HTTPS เฉพาะ loopback สำหรับเว็บไซต์ใน htdocs; DB Studio ยังแยก origin เดิม • ต้องติดตั้ง CA ด้วยตัวเองในเครื่องที่เชื่อถือเท่านั้น');s.append(node('p',h.enabled?'● HTTPS enabled':'HTTPS disabled'));const port=field(s,'HTTPS port',h.port,'number');toolBtn(s,h.enabled?'อัปเดตใบรับรอง / Port':'เปิด HTTPS',async()=>{await api('tools/https-enable',{port:Number(port.value)});await loadTools();},'primary');toolBtn(s,'ปิด HTTPS',async()=>{await api('tools/https-disable',{});await loadTools();});if(h.ca){const a=node('a','ดาวน์โหลด Local CA (.pem)','button');a.href='data:application/x-pem-file;charset=utf-8,'+encodeURIComponent(h.ca);a.download='JSampp-Local-CA.pem';s.append(a);s.append(node('p','CA มีสิทธิ์ออกใบรับรอง: เก็บ private key ให้ปลอดภัย และลบ CA ออกจาก trust store เมื่อเลิกใช้','hint'));}s.append(node('p','Hosts: '+(h.hosts.join(', ')||'—'),'hint'));}
 if(toolTab==='plugins'){const s=toolSection('Plugin Manager','รองรับ declarative project template plugins API v1 • ไม่เรียกใช้ JavaScript ของปลั๊กอินใน Electron • ตรวจสอบโค้ด template ก่อน Start');const manifest=field(s,'Plugin manifest (JSON)', '', 'textarea');const example={apiVersion:1,id:'starter',name:'Static starter',description:'HTML starter template',templates:[{id:'html',name:'HTML website',files:{'index.html':'<!doctype html><html lang="en"><title>Hello</title><h1>Hello JSampp</h1></html>'}}]};toolBtn(s,'โหลดตัวอย่าง manifest',async()=>{manifest.value=JSON.stringify(example,null,2);});toolBtn(s,'ติดตั้ง Plugin',async()=>{await api('tools/plugin-install',{manifest:JSON.parse(manifest.value)});await loadTools();},'primary');for(const p of data.plugins){const g=toolSection(p.name,p.description||p.id);toolBtn(g,p.enabled?'ปิดใช้งาน':'เปิดใช้งาน',async()=>{await api('tools/plugin-enable',{id:p.id,enabled:!p.enabled});await loadTools();});toolBtn(g,'ถอนการติดตั้ง',async()=>{if(!confirm('ถอน plugin? โปรเจกต์ที่สร้างไว้จะไม่ถูกลบ'))return;await api('tools/plugin-remove',{id:p.id});await loadTools();});if(p.enabled)for(const t of p.templates){const name=field(g,t.name+' · Project name','');toolBtn(g,'สร้างโปรเจกต์',async()=>{await api('tools/plugin-create',{id:p.id,template:t.id,name:name.value.trim()});await refresh();});}}}
}
$('nav-tools').addEventListener('click',async()=>{try{await loadTools();$('tools').showModal();}catch(e){notice(e.message);}});loadTools(false).catch(()=>{});
