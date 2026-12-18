'use strict';
// Declarative, local-only extensions. No executable hooks or arbitrary privileged APIs.
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const idOK=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(s);
function validate(m){if(!m||m.apiVersion!==1||!idOK(m.id)||typeof m.name!=='string'||m.name.length>80||!Array.isArray(m.templates)||m.templates.length>20)throw Error('Invalid plugin manifest');const ids=new Set();return {apiVersion:1,id:m.id,name:m.name,description:String(m.description||'').slice(0,500),templates:m.templates.map(t=>{if(!idOK(t.id)||ids.has(t.id)||typeof t.name!=='string'||t.name.length>80||!t.files||typeof t.files!=='object'||Array.isArray(t.files))throw Error('Invalid template');ids.add(t.id);const entries=Object.entries(t.files);if(!entries.length||entries.length>50)throw Error('Invalid file count');let size=0;for(const [n,v] of entries){if(n.length>200||!n.split('/').every(s=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(s)&&!s.endsWith('.')&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))||typeof v!=='string')throw Error('Invalid template path or contents');size+=Buffer.byteLength(v);}if(size>500000)throw Error('Template too large');return {id:t.id,name:t.name,files:Object.fromEntries(entries)};})};}
class Plugins{
 constructor(root,projectsRoot){this.root=root;this.projectsRoot=projectsRoot;fs.mkdirSync(root,{recursive:true,mode:0o700});}
 file(id){if(!idOK(id))throw Error('Invalid plugin ID');return path.join(this.root,id+'.json');}
 read(id){const file=this.file(id);if(!fs.lstatSync(file).isFile())throw Error('Invalid plugin file');const x=JSON.parse(fs.readFileSync(file));return {manifest:validate(x.manifest),enabled:x.enabled===true};}
 list(){return fs.readdirSync(this.root).filter(n=>n.endsWith('.json')).flatMap(n=>{try{const {manifest:m,enabled}=this.read(n.slice(0,-5));return [{id:m.id,name:m.name,description:m.description,enabled,templates:m.templates.map(t=>({id:t.id,name:t.name}))}];}catch{return [];}});}
 write(id,x){const file=this.file(id),tmp=file+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';fs.writeFileSync(tmp,JSON.stringify(x,null,2),{flag:'wx',mode:0o600});try{fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}}
 install(input){const manifest=validate(input);if(fs.existsSync(this.file(manifest.id)))throw Error('Remove existing plugin before reinstalling');this.write(manifest.id,{manifest,enabled:false});}
 enable(id,enabled){const x=this.read(id);this.write(id,{...x,enabled:enabled===true});}
 remove(id){fs.unlinkSync(this.file(id));}
 create(id,template,name){if(!idOK(name))throw Error('Project name: lowercase letters, numbers, hyphens');const x=this.read(id);if(!x.enabled)throw Error('Enable plugin first');const t=x.manifest.templates.find(t=>t.id===template);if(!t)throw Error('Unknown template');const dest=path.join(this.projectsRoot,name);fs.mkdirSync(dest,{mode:0o700});try{for(const [n,v] of Object.entries(t.files)){const f=path.join(dest,n);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,v,{flag:'wx',mode:0o600});}}catch(e){fs.rmSync(dest,{recursive:true,force:true});throw e;}return name;}
}
module.exports={Plugins,validate};
