"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { QuickTunnel } = require("../lib/quick-tunnel");
const { Website } = require("../lib/website");
const { createControlServer } = require("../lib/control-server");

const local = "127.0.0.1";
async function listen(server) {
  await new Promise((ok, fail) => server.once("error", fail).listen(0, local, ok));
  return server.address().port;
}
async function port() {
  const server = http.createServer();
  const p = await listen(server);
  await new Promise(ok => server.close(ok));
  return p;
}
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise(ok => setTimeout(ok, 10));
  }
  throw Error("Timeout");
}
function fakeCloudflared(port) {
  const child = Object.assign(new EventEmitter(), {
    port, exitCode: null, stdout: new PassThrough(), stderr: new PassThrough(),
    kill() { this.killed = true; this.emit("exit", 0); },
  });
  return child;
}

test("Internet link requires explicit confirmation for the active share and only proxies that project", async t => {
  const backend = http.createServer((req, res) => {
    res.end([req.url, req.headers.host, req.headers["x-forwarded-proto"]].join(" "));
  });
  const appPort = await listen(backend);
  const item = { role:"app", port:appPort, script:"start", phase:"run" };
  const job = { state:"running", children:new Map([["app",item]]) };
  const children = [];
  const website = new Website(undefined, () => new QuickTunnel(port => {
    const child = fakeCloudflared(port);
    children.push(child);
    return child;
  }));
  const projects = {
    website, jobs:new Map([["demo",job]]), storageLocks:new Set(), port:8080,
    get:()=>({config:{services:[item],apiPrefix:"/api"}}),
    summary:()=>[],
  };
  const control = createControlServer({projects,port:await port(),log(){}});
  t.after(async () => { website.close(); await control.stop(); backend.close(); });
  await control.start();
  const {origin,hash} = new URL(control.url);
  const headers = {Origin:origin, Authorization:"Bearer " + hash.slice(1), "Content-Type":"application/json"};
  const request = (route, body, auth=headers) => fetch(origin + "/portal/api/" + route, {
    headers:auth, method:"POST", body:JSON.stringify({id:"demo",...body}),
  });
  const lanPort = await port();
  const lan = "http://" + local + ":" + lanPort;
  const open = () => request("share",{host:local, port:lanPort, confirm:true});
  assert.equal((await open()).status,200);
  const session = website.status().session;
  const options = { session, enable:true, confirmPublic:true };
  assert.equal(website.status().internet.state,"off");
  assert.equal((await request("internet",options,{})).status,401);
  assert.equal((await request("internet",options,{...headers,Origin:"http://localhost"})).status,403);
  for (const bad of [{id:"other"}, {session:"old"}, {confirmPublic:false}, {enable:"true"}])
    assert.equal((await request("internet",{...options,...bad})).status,400);
  assert.equal(children.length,0);
  assert.equal((await request("internet",options)).status,200);
  await until(()=>children.length===1);
  const child=children[0];
  assert.notEqual(child.port,lanPort);
  assert.equal(website.sites.get("demo").tunnel.session.server.address().address,local);
  const internal = "http://" + local + ":" + child.port;
  assert.equal((await request("internet",options)).status,400);
  assert.equal((await fetch(internal)).status,503);
  child.stderr.write("https://example.trycloudflare.com.other.invalid\n");
  child.stdout.write("Registered tunnel connection connIndex=0\n");
  assert.equal(website.status().internet.state,"starting");
  child.stderr.write("INF |  https://example-test.try");
  child.stderr.write("cloudflare.com   |\r\n");
  assert.equal(website.status().internet.url,"https://example-test.trycloudflare.com");
  assert.equal(await (await fetch(internal+"/api?q=1")).text(),"/api?q=1 example-test.trycloudflare.com https");
  for (const route of ["/jsadmin/","/portal/api/projects","/.env","/node_modules/index.js"])
    assert.equal((await fetch(internal+route)).status,404);
  assert.equal((await request("share-pause",{session,suspended:true})).status,200);
  assert.equal((await fetch(internal)).status,503);
  assert.equal((await fetch(lan)).status,503);
  assert.equal((await request("share-pause",{session,suspended:false})).status,200);
  assert.equal((await fetch(internal)).status,200);
  assert.equal(website.status().internet.url,"https://example-test.trycloudflare.com");
  website.paused=true;
  assert.equal((await fetch(internal)).status,503);
  website.paused=false;
  assert.equal((await request("internet",{session,enable:false})).status,200);
  assert.equal(child.killed,true);
  await assert.rejects(fetch(internal));
  assert.equal(await (await fetch(lan)).text(),"/ "+local+":"+lanPort+" http");
  await request("internet",options);
  await until(()=>children.length===2);
  child.emit("close",0);
  assert.equal(website.status().internet.state,"starting");
  await request("unshare",{});
  assert.equal(children[1].killed,true);
  assert.equal(website.status(),null);
  await open();
  assert.equal((await request("internet",options)).status,400);
  assert.equal(website.status().internet.state,"off");
});

test("independent simulated Internet links survive sibling shutdown and close together", async t => {
  const children = [];
  const website = new Website(undefined, () => new QuickTunnel(p => {
    const child = fakeCloudflared(p);
    children.push(child);
    return child;
  }));
  const projects = {
    storageLocks:new Set(), jobs:new Map(),
    get:id=>({config:{services:[projects.jobs.get(id).children.get("app")]}}),
  };
  t.after(()=>website.close());
  const urls = [];
  for (const id of ["first","second"]) {
    const backend = http.createServer((req,res)=>res.end(id));
    const item = {role:"app",port:await listen(backend),script:"start",phase:"run"};
    t.after(()=>backend.close());
    projects.jobs.set(id,{state:"running",children:new Map([["app",item]])});
    await website.open(projects,id,local,await port(),[]);
    website.internet(id,website.status(id).session,true);
    await until(()=>children.length === urls.length + 1);
    const child = children.at(-1);
    child.stderr.write("https://" + id + ".trycloudflare.com\nRegistered tunnel connection\n");
    urls.push("http://" + local + ":" + child.port);
    assert.equal(await (await fetch(urls.at(-1))).text(),id);
  }
  website.close("first");
  assert.equal(children[0].killed,true);
  await assert.rejects(fetch(urls[0]));
  assert.equal(await (await fetch(urls[1])).text(),"second");
  await website.open(projects,"first",local,await port(),[]);
  website.internet("first",website.status("first").session,true);
  await until(()=>children.length === 3);
  website.group("close",website.list().map(site=>site.session));
  assert.equal(children.every(child=>child.killed),true);
  assert.deepEqual(website.list(),[]);
  await assert.rejects(fetch(urls[1]));
});

test("missing, timeout, process exit and cancellation all close the loopback listener", async () => {
  for (const mode of ["missing","timeout","disconnected","cancel"]) {
    let child;
    const tunnel = new QuickTunnel(port => {
      if (mode==="missing") throw Error("missing");
      return child=fakeCloudflared(port);
    },mode==="timeout" ? 100 : 2000);
    const server = http.createServer();
    try {
      tunnel.open(server);
      if (mode==="cancel") tunnel.close();
      if (mode==="disconnected") {
        await until(()=>child);
        child.stderr.write("https://example-test.trycloudflare.com\nRegistered tunnel connection\n");
        assert.equal(tunnel.status().state,"ready");
        child.emit("exit",1);
      }
      await until(()=>tunnel.status().state!=="starting");
      await new Promise(ok=>setImmediate(ok));
      assert.equal(server.listening,false);
      assert.equal(tunnel.status().url,null);
      assert.equal(tunnel.status().error,mode==="cancel" ? null : mode);
      if(mode==="timeout") assert.equal(child.killed,true);
    } finally { tunnel.close(); }
  }
});
