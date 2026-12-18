"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const https = require("node:https");
const { X509Certificate } = require("node:crypto");
const { BackupScheduler } = require("../lib/backup-scheduler");
const { NodeRuntimes } = require("../lib/node-runtimes");
const { Plugins } = require("../lib/plugins");
const { LocalHttps } = require("../lib/local-https");
const { Projects } = require("../lib/projects");
const { createJsServer } = require("../server-core");
const { createControlServer } = require("../lib/control-server");
const { provisionProjectDb } = require("../lib/project-db");
function temp(t) {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp24-"));
  t.after(() => fs.rmSync(p, { recursive: true, force: true }));
  return p;
}
const port = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
test("backup schedule, retention, failed dump cleanup and no overlap", async (t) => {
  const root = temp(t);
  let now = Date.UTC(2026, 0, 1),
    fail = false,
    count = 0;
  const settings = {};
  const b = new BackupScheduler({
    root,
    maria: { running: true },
    settings,
    save: () => { },
    clock: () => now,
    dump: async (dbs, file) => {
      assert.deepEqual(dbs, ["demo"]);
      count++;
      fs.writeFileSync(file, "test");
      if (fail) throw Error("dump failed");
    },
  });
  assert.throws(() =>
    b.configure({
      enabled: true,
      intervalHours: 1,
      retain: 2,
      databases: ["mysql"],
    }),
  );
  b.configure({
    enabled: true,
    intervalHours: 1,
    retain: 2,
    databases: ["demo"],
  });
  await b.tick();
  await b.tick();
  assert.equal(count, 1);
  now += 3600000;
  await b.tick();
  now += 3600000;
  await b.tick();
  assert.equal(b.status().files.length, 2);
  fail = true;
  now += 3600000;
  await assert.rejects(b.tick(), /dump failed/);
  assert.equal(b.status().files.length, 2);
  assert.equal(
    fs.readdirSync(root).some((x) => x.endsWith(".part")),
    false,
  );
  assert.equal(settings.backupSchedule.lastError, "dump failed");
});
test("runtime rejects unsafe versions and mismatching official checksum", async (t) => {
  const root = temp(t);
  let fetched = 0;
  const r = new NodeRuntimes(root, {
    fetch: async (url) => {
      fetched++;
      const p = { win32: "win", darwin: "darwin", linux: "linux" }[
        process.platform
      ],
        a = { x64: "x64", arm64: "arm64", ia32: "x86" }[process.arch];
      return (
        "a".repeat(64) +
        "  node-v22.16.0-" +
        p +
        "-" +
        a +
        (p === "win" ? ".zip" : ".tar.gz")
      );
    },
    get: async (url, dest) => {
      fs.writeFileSync(dest, "bad");
      return "b".repeat(64);
    },
  });
  await assert.rejects(r.install("../../bad"), /exact/);
  assert.equal(fetched, 0);
  await assert.rejects(r.install("22.16.0"), /SHA-256/);
  assert.equal(r.pending, null);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.throws(() => r.resolve("22.16.0"), /Install/);
});
test("plugin manifest validation, enable, create, uninstall, traversal rejection", (t) => {
  const dir = temp(t),
    root = path.join(dir, "htdocs");
  fs.mkdirSync(root);
  const p = new Plugins(path.join(dir, "plugins"), root);
  const m = {
    apiVersion: 1,
    id: "demo",
    name: "Demo",
    templates: [
      {
        id: "static",
        name: "HTML",
        files: { "index.html": "hello", "assets/style.css": "body{}" },
      },
    ],
  };
  assert.throws(
    () =>
      p.install({
        ...m,
        templates: [{ ...m.templates[0], files: { "../escape": "bad" } }],
      }),
    /path/,
  );
  p.install(m);
  assert.throws(() => p.create("demo", "static", "site"), /Enable/);
  p.enable("demo", true);
  p.create("demo", "static", "site");
  assert.equal(
    fs.readFileSync(path.join(root, "site/index.html"), "utf8"),
    "hello",
  );
  assert.throws(() => p.create("demo", "static", "site"));
  p.remove("demo");
  assert.equal(p.list().length, 0);
  assert.equal(fs.existsSync(path.join(root, "site")), true);
});
test("HTTPS with trusted local CA, correct hostname, redirect scheme and admin isolation", async (t) => {
  const dir = temp(t),
    root = path.join(dir, "htdocs");
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root, "demo"));
  fs.writeFileSync(path.join(root, "demo/index.html"), "secure");
  const wp = await port(),
    hp = await port(),
    ap = await port();
  const projects = new Projects({ root, port: wp });
  const settings = { adminPort: ap };
  const tls = new LocalHttps({
    root: path.join(dir, "ca"),
    projects,
    settings,
    save: () => { },
    createServer: (port, tlsOptions) =>
      createJsServer({
        root,
        port,
        projects,
        tlsOptions,
        adminUrl: `http://127.0.0.1:${ap}/jsadmin/`,
      }),
  });
  await tls.enable(hp);
  t.after(() => tls.disable(false));
  const st = tls.status();
  assert.equal(new X509Certificate(st.ca).ca, true);
  const host = projects.get("demo").host;
  const req = (hostname, url) =>
    new Promise((resolve, reject) => {
      https
        .get(
          {
            host: "127.0.0.1",
            servername: hostname,
            port: hp,
            path: url,
            headers: { Host: hostname + ":" + hp },
            ca: st.ca,
          },
          (r) => {
            let b = "";
            r.on("data", (c) => (b += c));
            r.on("end", () =>
              resolve({
                status: r.statusCode,
                body: b,
                location: r.headers.location,
              }),
            );
          },
        )
        .on("error", reject);
    });
  assert.equal((await req(host, "/")).body, "secure");
  assert.equal(
    (await req("localhost", "/demo/")).location,
    `https://${host}:${hp}/`,
  );
  assert.equal(
    (await req(host, "/jsadmin/")).location,
    `http://127.0.0.1:${ap}/jsadmin/`,
  );
  await assert.rejects(
    req("evil.localhost", "/"),
    /Hostname\/IP|does not match/,
  );
  await tls.enable(hp);
  assert.equal((await req(host, "/")).body, "secure");
});
test("database provisioning uses scoped non-root account and saves service env", async (t) => {
  const root = temp(t);
  const app = path.join(root, "app");
  fs.mkdirSync(app);
  fs.writeFileSync(
    path.join(app, "package.json"),
    JSON.stringify({ scripts: { start: "node index.js" } }),
  );
  const p = new Projects({ root, port: 8080 });
  const queries = [];
  const maria = {
    running: true,
    port: 3333,
    connect: async () => ({
      query: async (...a) => queries.push(a),
      end: async () => { },
    }),
  };
  const result = await provisionProjectDb(p, maria, "app", "app");
  assert.match(result.database, /^jsampp_/);
  assert.notEqual(result.user, "root");
  assert.match(queries[2][0], /GRANT SELECT, INSERT, UPDATE, DELETE/);
  assert.equal(p.get("app").config.services[0].env.DB_PORT, "3333");
  await assert.rejects(
    provisionProjectDb(p, maria, "app", "app"),
    /already configured/,
  );
});
test("new control APIs reject unauthenticated and cross-origin requests", async (t) => {
  const root = temp(t),
    ap = await port();
  const p = new Projects({ root, port: 8080 });
  const c = createControlServer({
    port: ap,
    projects: p,
    adminDir: root,
    log: () => { },
    handleAdmin: () => { },
    extensions: {
      runtimes: { status: async () => ({ installed: [] }) },
      backup: { status: () => ({}) },
      https: { status: () => ({}) },
      plugins: { list: () => [] },
    },
  });
  await c.start();
  t.after(() => c.stop());
  const origin = `http://127.0.0.1:${ap}`,
    url = origin + "/portal/api/tools",
    headers = { Authorization: "Bearer " + new URL(c.url).hash.slice(1) };
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { headers })).status, 200);
  assert.equal(
    (
      await fetch(url + "/plugin-install", {
        method: "POST",
        headers: {
          ...headers,
          Origin: "http://localhost:8080",
          "Content-Type": "application/json",
        },
        body: "{}",
      })
    ).status,
    403,
  );
});
test(
  "verified archive installation and per-service managed runtime execution (POSIX fixture)",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = temp(t),
      rdir = path.join(root, "runtimes");
    const v = process.versions.node,
      p = { darwin: "darwin", linux: "linux" }[process.platform],
      a = { x64: "x64", arm64: "arm64", ia32: "x86" }[process.arch];
    if (!p || !a) return t.skip("Unsupported test architecture");
    const base = `node-v${v}-${p}-${a}`,
      source = path.join(root, base);
    fs.mkdirSync(path.join(source, "bin"), { recursive: true });
    fs.mkdirSync(path.join(source, "lib/node_modules/npm/bin"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(source, "bin/node"),
      `#!/bin/sh\nexec '${process.execPath.replace(/'/g, "'\\''")}' "$@"\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(source, "lib/node_modules/npm/bin/npm-cli.js"),
      `require('node:http').createServer((q,r)=>r.end('managed runtime')).listen(Number(process.env.PORT),'127.0.0.1');`,
    );
    const archive = path.join(root, base + ".tar.gz");
    require("node:child_process").execFileSync("tar", [
      "-czf",
      archive,
      "-C",
      root,
      base,
    ]);
    const sha = require("node:crypto")
      .createHash("sha256")
      .update(fs.readFileSync(archive))
      .digest("hex");
    const r = new NodeRuntimes(rdir, {
      fetch: async () => sha + "  " + base + ".tar.gz",
      get: async (_u, d) => {
        fs.copyFileSync(archive, d);
        return sha;
      },
    });
    await r.install(v);
    assert.ok((await r.status()).installed.includes(v));
    const h = path.join(root, "htdocs");
    fs.mkdirSync(h);
    fs.mkdirSync(path.join(h, "app"));
    fs.writeFileSync(
      path.join(h, "app/package.json"),
      JSON.stringify({ scripts: { start: "node server.js" } }),
    );
    const svc = new Projects({ root: h, port: 8080, runtimes: r });
    const cfg = svc.get("app").config;
    cfg.services[0].runtime = v;
    cfg.services[0].port = await port();
    cfg.services[0].install = false;
    svc.save("app", cfg);
    t.after(() => svc.stopAll());
    await svc.start("app", { trust: true });
    for (let i = 0; i < 100 && svc.jobs.get("app").state === "starting"; i++)
      await new Promise((r) => setTimeout(r, 50));
    assert.equal(svc.jobs.get("app").state, "running");
    assert.equal(
      await (await fetch(`http://127.0.0.1:${cfg.services[0].port}`)).text(),
      "managed runtime",
    );
    await svc.stopAll();
  },
);
test(
  "backup dump subprocess streams gzip (POSIX fake client)",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = temp(t);
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(
      path.join(root, "bin/mariadb-dump"),
      "#!/bin/sh\nprintf 'CREATE TABLE demo (id INT);\\n'\n",
      { mode: 0o755 },
    );
    const b = new BackupScheduler({
      root: path.join(root, "backup"),
      settings: {},
      save: () => { },
      maria: {
        running: true,
        basedir: () => root,
        port: 3306,
        password: () => "fixture",
      },
    });
    b.configure({
      enabled: false,
      intervalHours: 24,
      retain: 2,
      databases: ["demo"],
    });
    const name = await b.run();
    assert.match(
      require("node:zlib")
        .gunzipSync(fs.readFileSync(path.join(b.root, name)))
        .toString(),
      /CREATE TABLE demo/,
    );
  },
);
