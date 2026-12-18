"use strict";
// Real integration test: requires a disposable MariaDB instance and npm network/cache.
// Never point this at a production database. Creates a uniquely named database + account, then removes those.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const mysql = require("mysql2/promise");
const { Projects } = require("../lib/projects");
const { createJsServer } = require("../server-core");
const { provisionProjectDb } = require("../lib/project-db");
const { BackupScheduler } = require("../lib/backup-scheduler");
const { gunzipSync } = require("node:zlib");
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const free = () =>
  new Promise((ok, bad) => {
    const s = net.createServer();
    s.once("error", bad);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });
async function run() {
  if (
    process.env.JSAMPP_E2E_DISPOSABLE !== "yes" ||
    !process.env.JSAMPP_E2E_DB_PASSWORD
  )
    throw Error(
      "Set JSAMPP_E2E_DISPOSABLE=yes and JSAMPP_E2E_DB_PASSWORD for a disposable local MariaDB",
    );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-next-e2e-"));
  const root = path.join(tmp, "htdocs");
  fs.mkdirSync(root);
  fs.cpSync(
    path.join(__dirname, "..", "sample-htdocs", "next-test"),
    path.join(root, "next-test"),
    { recursive: true },
  );
  const dbPort = Number(process.env.JSAMPP_E2E_DB_PORT || 3306),
    dbPass = process.env.JSAMPP_E2E_DB_PASSWORD;
  const connect = () =>
    mysql.createConnection({
      host: "127.0.0.1",
      port: dbPort,
      user: "root",
      password: dbPass,
    });
  const maria = {
    running: true,
    port: dbPort,
    connect,
    password: () => dbPass,
    basedir: () => process.env.JSAMPP_E2E_MARIADB_BASE || "/usr",
  };
  let provision, p, w;
  try {
    const wp = await free();
    p = new Projects({ root, port: wp });
    const cfg = p.get("next-test").config;
    for (const s of cfg.services) s.port = await free();
    p.save("next-test", cfg);
    provision = await provisionProjectDb(p, maria, "next-test", "backend");
    w = createJsServer({ root, port: wp, projects: p });
    await w.start();
    await p.start("next-test", { trust: true });
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      const j = p.jobs.get("next-test");
      if (j.state === "running") break;
      if (j.state === "error")
        throw Error(j.message + "\n" + j.logs.join("\n"));
      await delay(500);
    }
    assert.equal(p.jobs.get("next-test").state, "running");
    const base = `http://localhost:${wp}/next-test`;
    const request = (url, options = {}) =>
      new Promise((ok, bad) => {
        const req = require("http").request(
          {
            host: "127.0.0.1",
            port: wp,
            path: "/next-test" + url,
            method: options.method || "GET",
            headers: { Host: `localhost:${wp}`, ...options.headers },
          },
          (r) => {
            let body = "";
            r.on("data", (c) => (body += c));
            r.on("end", () => ok({ status: r.statusCode, body }));
          },
        );
        req.setTimeout(90000, () => req.destroy(Error("HTTP timeout")));
        req.on("error", bad);
        req.end(options.body);
      });
    const frontend = await request("/");
    assert.equal(frontend.status, 200, frontend.body.slice(0, 500));
    assert.match(frontend.body, /JSampp/);
    const title = "JSampp integration " + Date.now();
    const post = await request("/api/todos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    assert.equal(post.status, 201, post.body);
    const list = await request("/api/todos");
    assert.equal(list.status, 200, list.body);
    assert.ok(JSON.parse(list.body).some((x) => x.title === title));
    const c = await connect();
    try {
      const [rows] = await c.query(
        "SELECT title FROM `" + provision.database + "`.todos WHERE title=?",
        [title],
      );
      assert.equal(rows.length, 1);
    } finally {
      await c.end();
    }
    if (process.env.JSAMPP_E2E_DUMP === "yes") {
      const settings = {};
      const b = new BackupScheduler({
        maria,
        root: path.join(tmp, "backup"),
        settings,
        save: () => { },
      });
      b.configure({
        enabled: false,
        intervalHours: 24,
        retain: 3,
        databases: [provision.database],
      });
      const file = await b.run();
      assert.match(
        gunzipSync(fs.readFileSync(path.join(tmp, "backup", file))).toString(),
        /JSampp integration/,
      );
    }
    await p.stop("next-test");
    assert.equal((await request("/api/todos")).status, 503);
    console.log("NEXT + MARIADB E2E OK");
  } finally {
    await p?.stopAll();
    await w?.stop();
    if (provision) {
      const c = await connect();
      try {
        await c.query("DROP USER IF EXISTS ?@'127.0.0.1'", [provision.user]);
        await c.query("DROP DATABASE IF EXISTS `" + provision.database + "`");
      } finally {
        await c.end();
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
