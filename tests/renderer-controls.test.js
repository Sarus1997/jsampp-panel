'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../renderer/renderer.js'),'utf8');

async function panel() {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, {
      disabled: false, value: '', textContent: '', hidden: false,
      classList: { toggle() {} }, setAttribute() {}, matches() { return false; },
      addEventListener(name, fn) { this[name] = fn; },
    });
    return elements.get(id);
  };
  const state = {
    web: { running:false, port:8080, adminPort:8081, root:'/htdocs', transition:null },
    php: { installed:true, running:false, port:8082, transition:null },
    mariadb: { installed:true, running:false, starting:false, port:3306, supported:true },
    installing:false, update:null,
  };
  const calls = [];
  let onStatus;
  const publish = () => onStatus(structuredClone(state));
  const api = {
    getState: async () => structuredClone(state),
    onLog() {}, onInstall() {}, onStatus(fn) { onStatus=fn; },
    async startPhp(port) {
      calls.push(['startPhp',port]); state.php.running=true; state.php.port=Number(port); publish();
      return {ok:true};
    },
    async stopPhp() { state.php.running=false; publish(); return {ok:true}; },
    async startWeb(port) {
      calls.push(['startWeb',port]); state.web.transition='starting'; publish();
      await Promise.resolve();
      state.web.running=true; state.web.port=Number(port); state.web.transition=null; publish();
      return {ok:true};
    },
    async stopWeb() {
      calls.push(['stopWeb']); state.web.transition='stopping'; publish();
      await Promise.resolve();
      state.web.running=false; state.web.transition=null; publish();
      return {ok:true};
    },
    async startMaria(port) { calls.push(['startMaria',port]); state.mariadb.running=true; publish(); return {ok:true}; },
    async stopMaria() { state.mariadb.running=false; publish(); return {ok:true}; },
  };
  vm.runInNewContext(source, {
    window:{ api, t: k=>k, fmtUptime:()=>'', addEventListener(){} },
    document:{getElementById:el, querySelectorAll:()=>[]},
    setInterval(){},
  });
  await Promise.resolve();
  const click = id => {
    assert.equal(el(id).disabled,false,id+' should be enabled');
    return el(id).click();
  };
  return {el,click,api,state,publish,calls};
}

test('web Start/Stop/Start remains clickable over repeated cycles', async () => {
  const p = await panel();
  for (let i=0;i<3;i++) {
    await p.click('web-toggle');
    assert.equal(p.el('web-toggle').textContent,'btnStop');
    assert.equal(p.el('web-toggle').disabled,false);
    await p.click('web-toggle');
    assert.equal(p.el('web-toggle').textContent,'btnStart');
    assert.equal(p.el('web-toggle').disabled,false);
    assert.equal(p.el('web-port').disabled,false);
  }
  assert.equal(p.calls.length,6);
});

test('failed start and thrown IPC error both allow retry', async () => {
  const p=await panel(), start=p.api.startWeb;
  p.api.startWeb=async()=>({ok:false,error:'Address already in use'});
  await p.click('web-toggle');
  assert.equal(p.el('error').textContent,'Address already in use');
  assert.equal(p.el('web-toggle').disabled,false);
  p.api.startWeb=async()=>{throw Error('IPC error');};
  await p.click('web-toggle');
  assert.equal(p.el('error').textContent,'IPC error');
  assert.equal(p.el('web-toggle').disabled,false);
  p.api.startWeb=start;
  await p.click('web-toggle');
  assert.equal(p.state.web.running,true);
});

test('Web mode selection waits for Start and survives status updates', async () => {
  const p=await panel(), mode=p.el('web-mode'), port=p.el('web-port');
  port.value='9091';
  mode.value='node'; mode.change(); p.publish();
  assert.equal(mode.value,'node');
  assert.equal(port.value,'9091');
  assert.deepEqual(p.calls,[]);
  const start=p.api.startWeb, modes=[];
  p.api.startWeb=(value, selected)=>{
    modes.push(selected);
    p.state.web.nodeOnly=selected==='node';
    return start(value);
  };
  const pending=p.click('start-all');
  assert.equal(mode.disabled,true);
  await pending;
  assert.deepEqual(modes,['node']);
  assert.equal(p.state.web.port,9091);
  await p.click('stop-all');
  mode.value='mixed'; mode.change();
  assert.equal(p.el('web-title').textContent,'webTitle');
  assert.equal(p.state.web.running,false);
  await p.click('web-toggle');
  assert.deepEqual(modes,['node','mixed']);
});

test('Start All preserves edited ports and blocks concurrent web actions', async () => {
  const p=await panel();
  p.el('web-port').value='9090'; p.el('php-port').value='9092'; p.el('maria-port').value='3307';
  const pending=p.click('start-all');
  assert.equal(p.el('web-toggle').disabled,true);
  assert.equal(p.el('maria-toggle').disabled,true);
  assert.equal(p.el('admin-port').disabled,true);
  await p.el('web-toggle').click(); // even a synthetic event cannot bypass guard
  await pending;
  assert.deepEqual(p.calls,[['startWeb','9090'],['startPhp','9092'],['startMaria','3307']]);
  await p.click('web-toggle');
  await p.click('web-toggle');
  await p.click('stop-all');
  assert.equal(p.state.php.running,false);
  assert.equal(p.el('web-toggle').disabled,false);
  assert.equal(p.el('maria-toggle').disabled,false);
});

test('PHP can run independently and rejects duplicate Start All ports', async () => {
  const p = await panel();
  p.el('php-port').value='8080';
  await p.click('start-all');
  assert.equal(p.el('error').textContent,'phpPortConflict');
  assert.equal(p.calls.length,0);
  p.el('php-port').value='8092';
  await p.click('php-toggle');
  assert.equal(p.el('php-open').disabled,false);
  assert.equal(p.state.web.running,false);
  await p.click('web-toggle');
  await p.click('web-toggle');
  assert.equal(p.state.php.running,true);
  await p.click('stop-all');
  assert.equal(p.el('php-open').disabled,true);
});

test('external portal start/stop transition locks and unlocks controls', async () => {
  const p=await panel();
  p.state.web.transition='starting'; p.publish();
  assert.equal(p.el('web-toggle').disabled,true);
  assert.equal(p.el('start-all').disabled,true);
  p.state.web.running=true; p.state.web.transition=null; p.publish();
  assert.equal(p.el('web-toggle').disabled,false);
  p.state.web.transition='stopping'; p.publish();
  assert.equal(p.el('web-toggle').disabled,true);
  p.state.web.running=false; p.state.web.transition=null; p.publish();
  assert.equal(p.el('web-toggle').disabled,false);
  assert.equal(p.el('web-open').disabled,true);
});

test('state refresh failure after unsuccessful operation does not leave local busy lock',async()=>{
  const p=await panel();
  p.api.startWeb=async()=>({ok:false,error:'Failed'});
  p.api.getState=async()=>{throw Error('State unavailable');};
  await p.click('web-toggle');
  assert.equal(p.el('web-toggle').disabled,false);
  assert.equal(p.el('start-all').disabled,false);
  assert.equal(p.el('error').textContent,'State unavailable');
});

test('admin port ignores unchanged values and clears validation errors after saving', async () => {
  const {el, api, state, publish, calls} = await panel();
  api.setAdminPort = async port => {
    calls.push(port);
    state.web.adminPort = port;
    publish();
    return {ok:true};
  };
  const input = el('admin-port');
  await input.change();
  for (const [value, message] of [['', 'adminPortRange'], ['8080', 'adminPortConflict']]) {
    input.value = value;
    await input.change();
    assert.equal(el('error').textContent, message);
    assert.equal(input.value, 8081);
  }
  assert.deepEqual(calls, []);
  input.value = '8090';
  await input.change();
  assert.deepEqual(calls, [8090]);
  assert.equal(el('error').hidden, true);
});

test('Node only uses web port and DB Admin starts MariaDB only when needed',async()=>{
  const p=await panel();
  p.api.startWeb=async(port,mode)=>{
    assert.equal(mode,'node');assert.equal(Number(port),8080);
    p.state.web.running=true;p.state.web.nodeOnly=true;p.publish();return {ok:true};
  };
  let opened=0;
  p.api.openDbAdmin=async()=>{opened++;return {ok:true}};
  assert.equal(p.el('admin-open').disabled,true);
  const mode=p.el('web-mode');
  assert.equal(mode.value,'mixed');
  mode.value='node'; mode.change();
  assert.equal(p.el('web-title').textContent,'nodeTitle');
  assert.equal(p.state.web.running,false);
  assert.deepEqual(p.calls,[]);
  await p.click('web-toggle');
  assert.equal(mode.disabled,true);
  assert.equal(p.state.php.running,false);
  assert.equal(p.state.mariadb.running,false);
  await p.click('admin-open');
  assert.equal(p.state.mariadb.running,true);
  await p.click('web-toggle');
  await p.click('admin-open');
  await p.click('maria-toggle');
  await p.click('php-toggle');
  await p.click('admin-open');
  assert.equal(p.state.web.running,false);
  assert.equal(mode.disabled,false);
  assert.equal(mode.value,'node');
  assert.equal(opened,3);
  assert.equal(p.calls.filter(c=>c[0]==='startMaria').length,2);
});
