"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const net = require("node:net");
const { ServiceMonitor, usage, probe, options } = require("../lib/service-monitor");
const { PanelServices, ActivityLog } = require("../lib/panel-services");
const { Projects } = require("../lib/projects");

test("runtime installer rejects invalid packages without activating them", {skip:process.platform !== "win32" || process.arch !== "x64"}, async t=>{
  const {languageInstaller} = require("../lib/language-installer");
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"jsampp-languages-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const installer = languageInstaller(base,async () => "wrong");
  await assert.rejects(installer.install("../bad"),/unavailable/);
  for(const key of ["php","python"]){
    if(installer.status(key).override) continue;
    await assert.rejects(installer.install(key),/SHA-256/);
    assert.equal(installer.status(key).managed,false);
    assert.deepEqual(fs.readdirSync(path.join(base,"languages")),[]);
  }
});

test("PHP releases require the exact Windows x64 series and a SHA-256 digest", async () => {
  const {latestPackage} = require("../lib/language-installer");
  const zip = {path:"php-8.5.19-Win32-vs17-x64.zip",sha256:"a".repeat(64)};
  const read = async () => JSON.stringify({"8.5":{"ts-vs17-x64":{zip}}});
  assert.equal((await latestPackage("php",read)).version,"8.5.19");
  zip.path = "../"+zip.path;
  await assert.rejects(latestPackage("php",read), /metadata/);
  zip.path = "php-8.5.19-Win32-vs17-x64.zip";
  zip.sha256 = "bad";
  await assert.rejects(latestPackage("php",read), /metadata/);
});

test("Python looks up the highest stable patch and verifies the matching embed row", async () => {
  const {latestPackage} = require("../lib/language-installer");
  const link = v => '<a href="https://www.python.org/ftp/python/'+v+'/python-'+v+'-embed-amd64.zip">zip</a>';
  const index = ["3.14.9","3.14.11","3.15.0","3.14.12rc1"].map(link).join("");
  const row = v => '<tr><td>'+link(v)+'</td><td><code class="checksum">'+
    "a".repeat(32)+"<wbr>"+"b".repeat(32)+'</code></td></tr>';
  let detail = row("3.14.9");
  const read = async url => url.endsWith("/windows/") ? index : detail;
  await assert.rejects(latestPackage("python",read), /metadata/);
  detail += row("3.14.11");
  const pkg = await latestPackage("python",read);
  assert.equal(pkg.version,"3.14.11");
  assert.equal(pkg.digest,"a".repeat(32)+"b".repeat(32));
});

async function port() {
  const socket = net.createServer();
  await new Promise((ok, fail) => socket.once("error", fail).listen(0, "127.0.0.1", ok));
  const n = socket.address().port;
  await new Promise(ok => socket.close(ok));
  return n;
}
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise(ok => setTimeout(ok, 50));
  }
  throw Error("Wait timed out");
}
async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-recovery-"));
  const dir = path.join(root, "project");
  fs.mkdirSync(dir);
  const pkg = path.join(dir, "package.json");
  fs.writeFileSync(pkg, JSON.stringify({ scripts: { start: "node index.js" } }));
  fs.writeFileSync(path.join(dir, "index.js"), [
    'const http = require("node:http");',
    'http.createServer((req,res)=>{',
    ' if(req.url==="/crash") return process.exit(1);',
    ' res.end("ready");',
    '}).listen(+process.env.PORT,"127.0.0.1");',
  ].join("\n"));
  const policies = {};
  const projects = new Projects({root, port: 8080, policies});
  const config = projects.get("project").config;
  config.services[0].install = false;
  config.services[0].port = await port();
  projects.save("project", config);
  t.after(async () => {
    await projects.stopAll();
    fs.rmSync(root, {recursive: true, force: true});
  });
  return {projects, root, policies, pkg, url:"http://127.0.0.1:" + config.services[0].port};
}

test("HTTP check handles a responsive API root, custom path, failures and timeout", async t => {
  const server = http.createServer((req, res) => {
    if (req.url === "/slow") return;
    res.writeHead(req.url === "/bad" ? 503 : req.url === "/ok" ? 200 : 404);
    res.end("done");
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const n = server.address().port;
  assert.equal((await probe(n, "")).ok, true);
  assert.equal((await probe(n, "/ok")).ok, true);
  assert.equal((await probe(n, "/bad")).ok, false);
  assert.equal((await probe(n, "/missing")).ok, false);
  assert.equal((await probe(n, "/slow", 100)).status, "timeout");
  for (const route of ["//remote", "http://example.org", "/a\nb", "/x?y"])
    assert.throws(() => options({route}), /path/);
  assert.throws(() => options({memoryMB:-5}), /RAM/);
  assert.throws(() => options({startup:"other"}), /startup/);
});

test("CPU and RAM include descendants exactly once and ignore other processes", () => {
  const rows = [
    {pid:1,parent:0,bytes:1,cpu:0}, {pid:2,parent:1,bytes:2,cpu:50},
    {pid:3,parent:2,bytes:3,cpu:100}, {pid:4,parent:0,bytes:99,cpu:500},
  ];
  const first = usage(rows, [1,2], null, 1000, 2);
  assert.equal(first.bytes,6);
  assert.equal(first.cpu,null);
  rows[2].cpu += 500;
  assert.equal(usage(rows,[1],first,2000,2).cpu,25);
  assert.equal(usage(rows,[7],first,2000,2),null);
});

test("monitor respects health timing, memory threshold and manual stops during a probe", async () => {
  const events = [], j = {id:"x",state:"running",policy:options({restart:true}),since:1,overLimit:0,
    children:new Map([["app",{role:"app",child:{pid:1}}]])};
  const p = {jobs:new Map([["x",j]]),write(){},interrupt:(_job,phase)=>events.push(phase)};
  const monitor = new ServiceMonitor(p);
  monitor.snapshot = async () => [{pid:1,parent:0,bytes:2*1048576,cpu:0}];
  monitor.probe = async () => ({ok:false,status:503});
  await monitor.tick(15001);
  assert.equal(j.health,undefined);
  for (const now of [30001, 60001, 90001]) await monitor.tick(now);
  assert.deepEqual(events,["health"]);
  j.policy = options({memoryMB:1,health:false});
  await monitor.tick(105001);
  assert.equal(events.length,1);
  await monitor.tick(120001);
  assert.deepEqual(events,["health","memory"]);
  j.policy = options({restart:true});
  monitor.probe = async () => {j.cancelled=true; return {ok:false,status:503};};
  await monitor.tick(150001);
  assert.equal(events.length,2);
});

test("startup is opt-in, bound to the trusted workspace and revoked on npm changes", async t => {
  const {projects, root, policies, pkg} = await fixture(t);
  await projects.startSelected();
  assert.equal(projects.jobs.size,0);
  assert.throws(()=>projects.configureServices("project",{startup:"normal"},false), /trust/);
  projects.configureServices("project",{startup:"normal"},true);
  const next = new Projects({root,port:8080,policies:JSON.parse(JSON.stringify(policies))});
  try {
    await next.startSelected();
    await next.jobs.get("project").work;
    assert.equal(next.summary()[0].state,"running");
    assert.equal(next.website.status(),null);
  } finally { await next.stopAll(); }
  fs.appendFileSync(pkg," ");
  await projects.startSelected();
  assert.equal(projects.summary()[0].diagnostic.phase,"startup");
  assert.equal(projects.jobs.get("project").children.size,0);
});

test("restart backoff begins after slow process cleanup", async t => {
  const {projects:p} = await fixture(t);
  p.retryDelays = [100];
  const job = {
    id: "project", state: "running", policy: options({restart:true}),
    attempts: [], logs: [], children: new Map([["app", {child:{pid:1}}]]),
  };
  p.jobs.set(job.id, job);
  // Model POSIX process-group cleanup taking longer than the configured backoff.
  p.kill = async item => {
    await new Promise(ok => setTimeout(ok, 250));
    item.exited = true;
  };
  await p.interrupt(job, "run", "fixture crash");
  assert.equal(job.state, "starting");
  assert.equal(job.cleaning, false);
  assert.ok(job.retryAt > Date.now(), "restart deadline must follow cleanup");
  await p.stop(job.id);
  assert.equal(job.retryAt, null);
  assert.equal(job.state, "stopped");
});

test("crash recovery keeps an active share, manual unshare and stop cancel recovery", async t => {
  const {projects:p,url} = await fixture(t);
  p.retryDelays = [350,350,350];
  p.configureServices("project",{restart:true},false);
  await p.start("project",{trust:true});
  await p.jobs.get("project").work;
  const job = () => p.jobs.get("project");
  assert.equal(job().state,"running");
  await p.website.open(p,"project","127.0.0.1",await port(),[]);
  const shared = p.website.status().url;
  const crash = async () => {
    await fetch(url + "/crash").catch(()=>{});
    await waitFor(()=>job().retryAt && !job().cleaning);
  };
  await crash();
  assert.equal((await fetch(shared)).status,503);
  await waitFor(()=>job().state==="running");
  assert.equal(job().restartCount,1);
  assert.equal(await (await fetch(shared)).text(),"ready");
  await crash();
  p.website.close();
  await waitFor(()=>job().state==="running");
  assert.equal(p.website.status(),null);
  await crash();
  await p.stop("project");
  await new Promise(ok=>setTimeout(ok,500));
  assert.equal(job().state,"stopped");
  assert.equal(job().children.size,0);
});

test("restart loop is bounded and modified scripts are never retried automatically", async t => {
  const {projects:p,pkg} = await fixture(t);
  p.retryDelays = [30];
  p.configureServices("project",{restart:true},false);
  await p.start("project",{trust:true});
  const job = () => p.jobs.get("project");
  await job().work;
  await p.interrupt(job(),"health","test failure");
  await waitFor(()=>job().state==="running");
  await p.interrupt(job(),"health","second failure");
  assert.equal(job().state,"error");
  assert.equal(job().children.size,0);
  assert.match(job().logs.join(" "),/Restart limit/);
  await p.start("project",{trust:true});
  await job().work;
  fs.appendFileSync(pkg," ");
  await p.interrupt(job(),"health","test change");
  await waitFor(()=>job().state==="error");
  assert.match(job().message,/confirm trust/);
});

test("over-limit project actually stops after two samples, leaving other services untouched", async t => {
  const {projects:p} = await fixture(t);
  p.configureServices("project",{memoryMB:1,health:false},false);
  await p.start("project",{trust:true});
  const j = p.jobs.get("project");
  await j.work;
  p.monitor.snapshot = async () => [
    {pid:j.children.get("app").child.pid,parent:0,bytes:2097152,cpu:100},
  ];
  await p.monitor.tick();
  assert.equal(j.state,"running");
  await p.monitor.tick();
  assert.equal(j.state,"error");
  assert.equal(j.diagnostic.phase,"memory");
  assert.equal(j.children.size,0);
});

test("log rotation retains at most three bounded files", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"jsampp-log-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const log = new ActivityLog(dir,250);
  for (let i=0;i<20;i++) log.append("demo","entry " + i);
  log.flush();
  assert.equal(log.error,null);
  const files = fs.readdirSync(dir);
  assert.equal(files.length,3);
  assert.ok(files.every(name=>fs.statSync(path.join(dir,name)).size<=250));
  assert.match(fs.readFileSync(log.file,"utf8"),/entry 19/);
});

test("tray, login and sleep prevention require explicit choices and release on exit", () => {
  const calls = [];
  let login = false;
  const electron = {
    app:{isPackaged:true,getAppPath:()=>"project",
      setLoginItemSettings:opts=>{ login=opts.openAtLogin; },getLoginItemSettings:()=>({openAtLogin:login})},
    powerSaveBlocker:{start:type=>{calls.push(type);return 0;},stop:id=>calls.push(id)},
    nativeImage:{createFromPath:()=>({isEmpty:()=>false,resize:()=>({})})},
    Tray:class { setToolTip(){} on(){} setContextMenu(){} destroy(){calls.push("destroy");} },
    Menu:{buildFromTemplate:items=>items},
  };
  const prefs = {};
  const control = new PanelServices(electron,prefs,()=>{},()=>{},os.tmpdir());
  control.set("python", true);
  control.set("php", true);
  control.set("php", false);
  const reopened = new PanelServices(electron,JSON.parse(JSON.stringify(prefs)),()=>{},()=>{},os.tmpdir());
  assert.equal(reopened.status().python,true);
  assert.equal(reopened.status().php,false);
  control.power(true);
  assert.equal(control.status().awake,false);
  control.set("preventSleep",true);
  control.power(true);
  control.power(true);
  control.power(false);
  control.set("tray",true);
  if (control.canLogin) {
    control.set("login",true);
    assert.equal(control.status().login,true);
    control.set("login",false);
  }
  control.close();
  assert.deepEqual(calls,["prevent-app-suspension",0,"destroy"]);
});
