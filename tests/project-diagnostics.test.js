"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const {
  Projects,
  nextInfo,
  versionTooOld,
  failureHint,
} = require("../lib/projects");
const free = () =>
  new Promise((ok, bad) => {
    const s = net.createServer();
    s.once("error", bad);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });
const wait = async (fn) => {
  for (let i = 0; i < 140; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error("wait timeout");
};
test("Next engine diagnostics evaluate supported simple minimum versions", () => {
  assert.equal(versionTooOld("v18.20.8", ">=20.9.0"), true);
  assert.equal(versionTooOld("v20.8.0", ">=20.9.0"), true);
  assert.equal(versionTooOld("v20.9.0", ">=20.9.0"), false);
  assert.equal(versionTooOld("v22.16.0", ">=20.9.0"), false);
  assert.equal(versionTooOld("v18.0.0", "^18 || >=20"), false);
  assert.match(failureHint("EADDRINUSE"), /Port conflict/);
  assert.match(failureHint("Cannot find module next"), /Dependency/);
});
test("partial Next installation is repaired, exit logs preserved and retry starts", async (t) => {
  const tmp = fs.mkdtempSync(
    path.join(os.tmpdir(), "jsampp-project-diagnostics-"),
  );
  const root = path.join(tmp, "htdocs"),
    dir = path.join(root, "demo"),
    backend = path.join(dir, "backend");
  fs.mkdirSync(path.join(backend, "node_modules"), { recursive: true });
  fs.writeFileSync(
    path.join(backend, "package.json"),
    JSON.stringify({
      dependencies: { next: "16.4.6" },
      scripts: { dev: "next dev" },
    }),
  );
  fs.writeFileSync(
    path.join(backend, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/next": { engines: { node: ">=20.9.0" } } },
    }),
  );
  const npm = path.join(tmp, "fixture-npm.js");
  // This is deliberately a fixture, not a real npm or Next.js installation.
  fs.writeFileSync(
    npm,
    `
    const fs=require('node:fs'),path=require('node:path');
    if(process.argv[2]==='ci'){
      fs.mkdirSync('node_modules/next/dist/bin',{recursive:true});
      fs.mkdirSync('node_modules/.bin',{recursive:true});
      fs.writeFileSync('node_modules/next/package.json',JSON.stringify({engines:{node:'>=20.9.0'}}));
      fs.writeFileSync('node_modules/next/dist/bin/next','fixture');
      fs.writeFileSync(path.join('node_modules/.bin',process.platform==='win32'?'next.cmd':'next'),'fixture');
      fs.writeFileSync('installed-marker','yes');process.exit(0);
    }
    if(!fs.existsSync('allow-run')){console.error('Cannot find module fixture-failure');process.exit(1);}
    require('node:http').createServer((req,res)=>res.end('fixture ready')).listen(+process.env.PORT,'127.0.0.1');
  `,
  );
  const runtime = {
    node: process.execPath,
    npm,
    bin: path.dirname(process.execPath),
  };
  const p = new Projects({
    root,
    port: 8080,
    runtimes: { resolve: () => runtime },
  });
  t.after(async () => {
    await p.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const cfg = p.get("demo").config;
  cfg.services[0].port = await free();
  p.save("demo", cfg);
  assert.equal(nextInfo(dir, backend).installed, false);
  await p.start("demo", { trust: true });
  await wait(
    () => p.jobs.get("demo")?.state === "error" && !p.jobs.get("demo").cleaning,
  );
  const failed = p.summary()[0];
  assert.equal(failed.diagnostic.role, "backend");
  assert.equal(failed.diagnostic.phase, "run");
  assert.match(failed.diagnostic.hint, /Dependency/);
  assert.ok(
    failed.logs.join("\n").includes("Cannot find module fixture-failure"),
  );
  assert.ok(fs.existsSync(path.join(backend, "installed-marker")));
  assert.equal(nextInfo(dir, backend).installed, true);
  fs.writeFileSync(path.join(backend, "allow-run"), "yes");
  await p.start("demo", { trust: true });
  await wait(() => p.jobs.get("demo")?.state === "running");
  assert.equal(p.summary()[0].diagnostic, null);
  assert.equal(
    await (await fetch("http://127.0.0.1:" + cfg.services[0].port)).text(),
    "fixture ready",
  );
  await p.stop("demo");
  assert.equal(p.summary()[0].state, "stopped");
});
test("incompatible runtime or disabled dependency install fails before starting a Next service", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-next-preflight-"));
  const root = path.join(tmp, "htdocs"),
    dir = path.join(root, "demo");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      dependencies: { next: "16.4.6" },
      scripts: { dev: "next dev" },
    }),
  );
  const lock = path.join(dir, "package-lock.json");
  fs.writeFileSync(
    lock,
    JSON.stringify({
      packages: { "node_modules/next": { engines: { node: ">=99.0.0" } } },
    }),
  );
  const p = new Projects({
    root,
    port: 8080,
    runtimes: {
      resolve: () => ({
        node: process.execPath,
        npm: "never-run",
        bin: path.dirname(process.execPath),
      }),
    },
  });
  t.after(async () => {
    await p.stopAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const cfg = p.get("demo").config;
  cfg.services[0].port = await free();
  cfg.services[0].install = false;
  p.save("demo", cfg);
  await p.start("demo", { trust: true });
  await wait(
    () => p.jobs.get("demo")?.state === "error" && !p.jobs.get("demo").cleaning,
  );
  assert.match(p.summary()[0].message, /too old/);
  assert.equal(p.summary()[0].processes.length, 0);
  fs.writeFileSync(
    lock,
    JSON.stringify({
      packages: { "node_modules/next": { engines: { node: ">=20.9.0" } } },
    }),
  );
  await p.start("demo", { trust: true });
  await wait(
    () => p.jobs.get("demo")?.state === "error" && !p.jobs.get("demo").cleaning,
  );
  assert.match(p.summary()[0].message, /missing dependencies/);
});
