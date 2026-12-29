const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { Projects } = require("../lib/projects");
const { createJsServer } = require("../server-core");
const { createControlServer } = require("../lib/control-server");
const port = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
const wait = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("wait timeout");
};
const req = (p, url, opts = {}) =>
  new Promise((resolve, reject) => {
    const q = require("node:http").request(
      {
        host: "127.0.0.1",
        port: p,
        path: url,
        method: opts.method || "GET",
        headers: { Host: `localhost:${p}`, ...opts.headers },
      },
      (r) => {
        const a = [];
        r.on("data", (c) => a.push(c));
        r.on("end", () =>
          resolve({
            status: r.statusCode,
            headers: { get: (k) => r.headers[k.toLowerCase()] },
            text: async () => Buffer.concat(a).toString(),
          }),
        );
      },
    );
    q.on("error", reject);
    q.end(opts.body);
  });
function fixture(root, dir, label) {
  const d = path.join(root, dir);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(
    path.join(d, "package.json"),
    JSON.stringify({ name: "fixture", scripts: { start: "node server.js" } }),
  );
  fs.writeFileSync(
    path.join(d, "server.js"),
    `require('node:http').createServer((q,r)=>r.end(${JSON.stringify(label)}+' '+q.url)).listen(Number(process.env.PORT),'127.0.0.1')`,
  );
}
test("project supervisor, routing, portal authentication and filesystem protection", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-test-"));
  const outside = path.join(root, "..", "jsampp-secret-" + process.pid);
  fs.writeFileSync(outside, "secret");
  const wp = await port(),
    ap = await port(),
    fp = await port(),
    bp = await port(),
    cp = await port();
  fixture(root, "split/frontend", "frontend");
  fixture(root, "split/backend", "backend");
  fixture(root, "combined", "combined");
  fs.mkdirSync(path.join(root, "static"));
  fs.writeFileSync(path.join(root, "static", "index.html"), "static page");
  fs.writeFileSync(path.join(root, "static", ".env"), "secret");
  let symlinks = true;
  try {
    fs.symlinkSync(outside, path.join(root, "static", "escape.txt"));
    fs.symlinkSync(outside, path.join(root, "escape.txt"));
  } catch (e) {
    if (process.platform !== "win32") throw e;
    symlinks = false;
  }
  const m = new Projects({ root, port: wp });
  const split = m.get("split");
  split.config.services.forEach((s) => {
    s.port = s.role === "frontend" ? fp : bp;
    s.install = false;
  });
  m.save("split", { ...split.config, mount: "path", keepPrefix: false });
  const combined = m.get("combined");
  m.save("combined", {
    ...combined.config,
    services: combined.config.services.map((s) => ({
      ...s,
      port: cp,
      install: false,
    })),
  });
  const c = createControlServer({
    port: ap,
    extensions: {localPorts: () => ({php:8182})},
    projects: m,
    adminDir: root,
    log: () => { },
    handleAdmin: ({ res }) => res.end("admin"),
  });
  const w = createJsServer({
    root,
    port: wp,
    projects: m,
    adminUrl: c.adminUrl,
  });
  await c.start();
  await w.start();
  t.after(async () => {
    await Promise.all([m.stopAll(), w.stop(), c.stop()]);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  });
  const token = new URL(c.url).hash.slice(1),
    auth = { Authorization: "Bearer " + token };
  await t.test("detect split, combined and static", () => {
    assert.ok(fs.readdirSync(path.join(root, "split")).includes("jsampp-project.json"));
    assert.equal(m.get("split").config.mount, "path");
    assert.equal(m.scan().length, 3);
    assert.equal(m.get("split").config.services.length, 2);
    assert.equal(m.get("combined").config.services[0].role, "app");
    assert.equal(m.get("static").config.publicDir, ".");
  });
  await t.test("Portal lists local sites and empty folders without adding Node routes", async () => {
    for (const dir of ["test php","next-js","python"]) fs.mkdirSync(path.join(root,dir));
    fs.writeFileSync(path.join(root,"test php","index.php"),"");
    fs.writeFileSync(path.join(root,"python","app.py"),"");
    const result = await fetch(new URL("/portal/api/projects",c.url), {headers:auth});
    const {projects} = await result.json();
    assert.equal(projects.find(p=>p.name==="test php").url,"http://localhost:8182/test%20php/");
    assert.equal(projects.find(p=>p.name==="python").state,"stopped");
    assert.equal(projects.find(p=>p.name==="next-js").localKind,"empty");
    assert.equal(m.scan().length,3);
    assert.throws(()=>m.get("test php"),/not found/);
  });
  await t.test("reject unauthorized portal and wrong host/origin", async () => {
    assert.equal(
      (await fetch(`http://127.0.0.1:${ap}/portal/api/projects`)).status,
      401,
    );
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${ap}/portal/api/projects`, {
          headers: { ...auth, Origin: "http://localhost:9999" },
        })
      ).status,
      403,
    );
    assert.equal(
      (await req(ap, "/portal/api/projects", { headers: auth })).status,
      403,
    );
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${ap}/portal/api/projects`, {
          headers: auth,
        })
      ).status,
      200,
    );
  });
  await t.test(
    "admin redirect, hidden files, symlink rejection, encoded separator rejection",
    async () => {
      assert.equal(
        (await req(wp, "/jsadmin/")).headers.get("location"),
        c.adminUrl,
      );
      assert.equal((await req(wp, "/split/backend/package.json")).status, 404);
      assert.equal((await req(wp, "/split%2fbackend/server.js")).status, 400);
      if (symlinks) assert.equal((await req(wp, "/escape.txt")).status, 403);
      const host = m.get("static").host;
      assert.equal(
        await (
          await req(wp, "/", { headers: { Host: `${host}:${wp}` } })
        ).text(),
        "static page",
      );
      assert.equal(
        (await req(wp, "/.env", { headers: { Host: `${host}:${wp}` } })).status,
        404,
      );
      assert.equal(
        (await req(wp, "/escape.txt", { headers: { Host: `${host}:${wp}` } }))
          .status,
        404,
      );
    },
  );
  await t.test(
    "explicit trust, one-click split start, front and API forwarding",
    async () => {
      await assert.rejects(m.start("split"), /trust/);
      assert.equal((await req(wp, "/split/")).status, 503);
      const r = await fetch(`http://127.0.0.1:${ap}/portal/api/start`, {
        method: "POST",
        headers: {
          ...auth,
          Origin: `http://127.0.0.1:${ap}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: "split", trust: true }),
      });
      assert.equal(r.status, 200);
      await wait(() => m.jobs.get("split")?.state === "running");
      assert.equal(await (await req(wp, "/split/")).text(), "frontend /");
      assert.equal(
        await (await req(wp, "/split/api/test?q=1")).text(),
        "backend /api/test?q=1",
      );
      assert.throws(() => m.save("split", split.config), /Stop/);
    },
  );
  await t.test("multi-site sharing is opt-in, isolated and reversible", async () => {
    const sharePort = await port();
    const request = (verb, id, overrides = {}) => fetch(`http://127.0.0.1:${ap}/portal/api/${verb}`, {
      method: "POST",
      headers: { ...auth, Origin: `http://127.0.0.1:${ap}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id, host: "127.0.0.1", port: sharePort, confirm: true, ...overrides }),
    });
    assert.equal(m.website.status(), null);
    assert.equal((await request("share", "static", { confirm: false })).status, 400);
    assert.equal((await request("share", "static", { port: ap })).status, 400);
    assert.equal((await request("share", "static", { host: "0.0.0.0" })).status, 400);
    assert.equal((await request("share", "static")).status, 200);
    assert.equal((await request("share", "split")).status, 400);
    assert.equal(await (await req(sharePort, "/")).text(), "static page");
    for (const url of ["/jsadmin/", "/portal/api/projects", "/.env", "/split/", "/jsampp-project.json"]) {
      assert.equal((await req(sharePort, url)).status, 404);
    }
    const splitPort = await port();
    assert.equal((await request("share", "static", {port:splitPort})).status, 400);
    assert.equal((await request("share", "split", {port:splitPort})).status, 200);
    assert.equal(await (await req(splitPort, "/")).text(), "frontend /");
    assert.equal(await (await req(splitPort, "/api/list?q=1")).text(), "backend /api/list?q=1");
    assert.equal((await req(splitPort, "/jsadmin/")).status, 404);
    assert.equal((await req(splitPort, "/portal/")).status, 404);
    const session = m.website.status("static").session;
    const sessions = m.website.list().map(site => site.session);
    assert.equal(new Set(sessions).size, 2);
    const group = (action, overrides = {}) => request("sharing-group", undefined, {action, sessions, ...overrides});
    assert.equal((await request("share-pause", "static", {session:"stale", suspended:true})).status, 400);
    assert.equal((await group("pause", {confirm:false})).status, 400);
    assert.equal((await group("close", {sessions:[session,session]})).status, 400);
    assert.equal((await request("share-pause", "static", {session, suspended:true})).status, 200);
    assert.equal((await req(sharePort, "/")).status, 503);
    assert.equal((await req(splitPort, "/")).status, 200);
    assert.equal((await group("pause")).status, 200);
    assert.equal((await req(splitPort, "/api/list")).status, 503);
    assert.equal((await group("resume")).status, 200);
    assert.equal((await req(sharePort, "/")).status, 503);
    assert.equal((await req(splitPort, "/")).status, 200);
    assert.equal((await request("share-pause", "static", {session, suspended:false})).status, 200);
    assert.equal(await (await req(sharePort, "/")).text(), "static page");
    assert.equal((await request("unshare", "static", {session})).status, 200);
    await assert.rejects(req(sharePort, "/"));
    assert.equal((await req(splitPort, "/")).status, 200);
    assert.equal((await request("share", "static")).status, 200);
    assert.equal((await request("unshare", "static", {session})).status, 400);
    assert.equal((await group("close")).status, 400);
    await m.stop("split");
    await assert.rejects(req(splitPort, "/"));
    assert.equal(await (await req(sharePort, "/")).text(), "static page");
    assert.equal((await group("close", {sessions:[m.website.status("static").session]})).status, 200);
    assert.equal(m.website.status(), null);
    await assert.rejects(req(sharePort, "/"));
  });
  await t.test(
    "combined project dedicated hostname and clean stop",
    async () => {
      await m.start("combined", { trust: true });
      await wait(() => m.jobs.get("combined")?.state === "running");
      const host = m.get("combined").host;
      assert.equal(
        await (
          await req(wp, "/hello", { headers: { Host: `${host}:${wp}` } })
        ).text(),
        "combined /hello",
      );
      await m.stop("combined");
      assert.equal(
        (await req(wp, "/hello", { headers: { Host: `${host}:${wp}` } }))
          .status,
        503,
      );
      assert.equal((await req(wp, "/split/")).status, 503);
    },
  );
  await t.test("reject external working folder or invalid config", () => {
    const c = m.get("combined").config;
    assert.throws(
      () =>
        m.save("combined", {
          ...c,
          services: [{ ...c.services[0], dir: "../../" }],
        }),
      /outside/,
    );
    assert.throws(
      () =>
        m.save("combined", {
          ...c,
          services: [{ ...c.services[0], script: "start & whoami" }],
        }),
      /Invalid/,
    );
  });
});
