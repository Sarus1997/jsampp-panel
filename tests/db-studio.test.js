'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('DB Studio preferences, API errors and stale schema responses', async t => {
  const map = new Map(), root={dataset:{},lang:''};
  let dark=true;
  global.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  global.document={documentElement:root,querySelector:()=>null};
  global.matchMedia=()=>({matches:dark});
  global.location={hash:''};
  const state=await import('../admin/core/state.js');
  const {api,getSchema,reloadTables}=await import('../admin/core/api.js');
  const {lang}=await import('../admin/core/i18n.js');
  const {S,store,shared,applyPrefs,setTheme,setSkin,effectiveTheme,skinMeta,themePreference,motionPreference}=state;
  await t.test('inherited dark-only skin cannot block explicit Light',()=>{
    Object.assign(shared,{theme:'dark',skin:'midnight',lang:'en'});
    applyPrefs();
    assert.equal(root.dataset.theme,'dark');
    assert.equal(root.dataset.skin,'midnight');
    assert.equal(lang(),'en');
    setTheme('light');
    assert.equal(root.dataset.theme,'light');
    assert.equal(root.dataset.skin,'macos');
    applyPrefs();
    assert.equal(themePreference(),'light');
    assert.equal(root.dataset.theme,'light');
    setTheme('dark');
    assert.equal(root.dataset.skin,'midnight');
  });
  await t.test('system preference follows OS, paper switches to light, invalid values fall back',()=>{
    setTheme('auto');dark=false;applyPrefs();
    assert.equal(effectiveTheme(),'light');
    assert.equal(skinMeta().id,'macos');
    dark=true;applyPrefs();
    assert.equal(root.dataset.theme,'dark');
    setSkin('paper');
    assert.equal(root.dataset.theme,'light');
    assert.equal(root.dataset.skin,'paper');
    store.set('theme','corrupted');store.set('motion','corrupted');applyPrefs();
    assert.equal(themePreference(),'auto');
    assert.equal(motionPreference(),'full');
    store.set('motion','off');applyPrefs();
    assert.equal(root.dataset.motion,'off');
  });
  await t.test('malformed URL hash does not throw',()=>{
    location.hash='#/bad%2/table';
    assert.deepEqual(state.parseHash(),{db:'bad%2',table:'table'});
  });
  await t.test('network and non-JSON responses are visible errors; reads have timeout, writes do not',async()=>{
    global.fetch=async (u,opt)=>{assert.ok(opt.signal instanceof AbortSignal);return {ok:true,status:200,json:async()=>{throw Error('invalid');}};};
    await assert.rejects(api('databases'),/Invalid JSON/);
    global.fetch=async(u,opt)=>{assert.equal(opt.signal,undefined);assert.equal(opt.headers['X-JSADMIN'],'1');return {ok:false,status:500,statusText:'Server Error',json:async()=>({error:'offline'})};};
    await assert.rejects(api('db/create',{}),/offline/);
  });
  await t.test('schema requests deduplicate and an older database response cannot overwrite active schema',async()=>{
    S.auth.authenticated=true;S.db='alpha';S.schema=null;
    const calls=[],pending={};
    global.fetch=async u=>{
      const db=new URL(u,'http://localhost').searchParams.get('db');calls.push(db);
      return new Promise(ok=>{pending[db]=()=>ok({ok:true,status:200,json:async()=>({tables:{[db]:{columns:[]}}})});});
    };
    const a=getSchema(),a2=getSchema();S.db='beta';const b=getSchema();
    assert.deepEqual(calls,['alpha','beta']);
    pending.beta();await b;pending.alpha();await Promise.all([a,a2]);
    assert.equal(S.schema.db,'beta');
    assert.deepEqual(Object.keys(S.schema.tables),['beta']);
  });
  await t.test('refresh from a prior database does not overwrite active table list',async()=>{
    S.db='alpha';S.tables=[];
    let complete;
    global.fetch=async()=>new Promise(ok=>{complete=()=>ok({ok:true,status:200,json:async()=>[{name:'old'}]});});
    const request=reloadTables();
    S.db='beta';S.tables=[{name:'new'}];complete();await request;
    assert.deepEqual(S.tables,[{name:'new'}]);
  });
});

test('large SQL result paginates DOM rows without dropping export data',async()=>{
  const {resultPage}=await import('../admin/components/data-table.js');
  const rows=Array.from({length:20001},(_,i)=>[i]);
  const first=resultPage(rows),last=resultPage(rows,999);
  assert.equal(first.rows.length,100);
  assert.equal(first.pages,201);
  assert.deepEqual(last.rows,[[20000]]);
  assert.equal(rows.length,20001);
});
