"use strict";
// Real integration test: requires a disposable MariaDB instance.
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-mariadb-e2e-"));
  const root = path.join(tmp, "htdocs");
  fs.mkdirSync(root);
  const id = "test-app";
  const project = path.join(root, id);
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
  let provision, p, w, php;
  try {
    fs.mkdirSync(path.join(project, "backend"), { recursive: true });
    fs.mkdirSync(path.join(project, "frontend"));
    fs.writeFileSync(path.join(project, "frontend", "index.html"), "<h1>JSAMPP</h1>");
    fs.writeFileSync(path.join(project, "backend", "package.json"), JSON.stringify({
      name: "integration-api", private: true, scripts: { start: "node server.js" },
    }));
    fs.writeFileSync(path.join(project, "jsampp-project.json"), JSON.stringify({
      services: [{ role: "backend", dir: "backend", script: "start", port: 24101, install: false }],
      publicDir: "frontend", spa: true, apiPrefix: "/api", mount: "host", keepPrefix: false,
    }));
    const api = require.resolve("./fixtures/mariadb-api");
    fs.writeFileSync(
      path.join(project, "backend", "server.js"),
      `require(${JSON.stringify(api)});\n`,
    );
    const wp = await free();
    p = new Projects({ root, port: wp });
    const { config: cfg, host } = p.get(id);
    for (const s of cfg.services) s.port = await free();
    p.save(id, cfg);
    provision = await provisionProjectDb(p, maria, id, "backend");
    w = createJsServer({ root, port: wp, projects: p, nodeOnly: true });
    await w.start();
    await p.start(id, { trust: true });
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      const j = p.jobs.get(id);
      if (j.state === "running") break;
      if (j.state === "error")
        throw Error(j.message + "\n" + j.logs.join("\n"));
      await delay(500);
    }
    assert.equal(p.jobs.get(id).state, "running");
    const request = (url, options = {}) =>
      new Promise((ok, bad) => {
        const req = require("http").request(
          {
            host: "127.0.0.1",
            port: wp,
            path: url,
            method: options.method || "GET",
            headers: { Host: `${host}:${wp}`, ...options.headers },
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
    assert.match(frontend.body, /JSAMPP/);
    const title = "JSAMPP integration " + Date.now();
    const post = await request("/api/todos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    assert.equal(post.status, 201, post.body);
    const list = await request("/api/todos");
    assert.equal(list.status, 200, list.body);
    assert.ok(JSON.parse(list.body).some((x) => x.title === title));
    if (process.env.JSAMPP_E2E_PHP === "yes") {
      const phpPort = await free();
      // Use the same disposable, scoped account as Node. Keep it outside htdocs.
      const { DB_NAME, DB_USER, DB_PASSWORD } = p.get(id).config.services[0].env;
      fs.writeFileSync(path.join(tmp, "db.json"), JSON.stringify({ DB_NAME, DB_USER, DB_PASSWORD }), { mode: 0o600 });
      fs.writeFileSync(path.join(root, "index.php"), `<?php
        $cfg = json_decode(file_get_contents(dirname(__DIR__).'/db.json'), true);
        $host = getenv('JSAMPP_DB_HOST');
        $port = (int)getenv('JSAMPP_DB_PORT');
        $pdo = new PDO("mysql:host=$host;port=$port;dbname=".$cfg['DB_NAME'].";charset=utf8mb4",
          $cfg['DB_USER'], $cfg['DB_PASSWORD']);
        if (isset($_POST['title'])) {
          $pdo->prepare("INSERT INTO todos (title) VALUES (?)")->execute([$_POST['title']]);
        }
        $db = new mysqli($host, $cfg['DB_USER'], $cfg['DB_PASSWORD'], $cfg['DB_NAME'], $port);
        $db->set_charset('utf8mb4');
        echo json_encode($db->query("SELECT title FROM todos")->fetch_all(MYSQLI_ASSOC));
      `);
      php = createJsServer({ root, port:phpPort, phpOnly:true, mariadb:{ info:() => ({ port:dbPort }) }, log:console.log });
      await php.start();
      const base = "http://localhost:" + phpPort + "/";
      const phpTitle = "เขียนจาก PHP ✓";
      const response = await fetch(base, { method:"POST", body:new URLSearchParams({ title:phpTitle }) });
      assert.equal(response.status, 200);
      assert.ok((await response.json()).some(row => row.title === title));
      assert.ok(JSON.parse((await request("/api/todos")).body).some(row => row.title === phpTitle));
      await php.stop();
      assert.equal((await request("/api/todos")).status, 200);
      console.log("NODE + PHP PDO + MYSQLI + MARIADB OK");
    }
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
        /JSAMPP integration/,
      );
    }
    await p.stop(id);
    assert.equal((await request("/api/todos")).status, 503);
    console.log("FULLSTACK + MARIADB E2E OK");
  } finally {
    await php?.stop();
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
