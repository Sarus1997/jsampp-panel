"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { NodeRuntimes } = require("../lib/node-runtimes");
const {
  Installer,
  mariadbPlan,
  mariadbChecksum,
  supported,
} = require("../lib/installer");
const { checksumFor, replaceDirectory } = require("../lib/verified-archive");
const { Projects } = require("../lib/projects");

const win = process.platform === "win32";
const v = "11.8.10";
const windows = mariadbPlan(v, "win32", "x64");
const filename = path.posix.basename(windows.rel);
const digest =
  "05d04b46763ea3dc9111bfc82dc061e0a158c682a73d31ba34b13f2653c88d17";
const other = "a".repeat(64);
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-updates-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, name, text = "fixture") {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function nodeFixture(root, version) {
  const dir = path.join(root, version);
  put(dir, win ? "node.exe" : "bin/node");
  put(
    dir,
    win
      ? "node_modules/npm/bin/npm-cli.js"
      : "lib/node_modules/npm/bin/npm-cli.js",
  );
}

test("Windows MariaDB 11.8.10 checks the package manifest first and matches ./zip exactly", async () => {
  let calls = 0;
  const result = await mariadbChecksum(v, windows, async (url) => {
    calls++;
    assert.ok(url.endsWith("/mariadb-11.8.10/winx64-packages/sha256sums.txt"));
    return (
      other +
      "  ./not-" +
      filename +
      "\r\n" +
      digest +
      "  ./" +
      filename +
      "\r\n"
    );
  });
  assert.equal(result, digest);
  assert.equal(calls, 1);
  assert.equal(checksumFor(other + " *" + filename, [filename]), other);
  assert.throws(
    () =>
      checksumFor(other + "  " + filename + "\n" + digest + "  " + filename, [
        filename,
      ]),
    /Conflicting/,
  );
});
test("MariaDB checks the Linux package directory and supports release-wide manifests", async () => {
  const plan = mariadbPlan(v, "linux", "x64");
  const calls = [];
  const hash = await mariadbChecksum(v, plan, async (url) => {
    calls.push(url);
    if (calls.length === 1) throw Error("HTTP 404");
    return other.toUpperCase() + " *./" + plan.rel;
  });
  assert.equal(hash, other);
  assert.ok(calls[0].endsWith("/bintar-linux-systemd-x86_64/sha256sums.txt"));
  assert.ok(calls[1].endsWith("/mariadb-11.8.10/sha256sums.txt"));
});
test("official API fallback checks the exact version and package", async () => {
  const read = async (url) => {
    if (!url.includes("/rest-api/")) throw Error("HTTP 404");
    return JSON.stringify({
      release_data: {
        [v]: {
          files: [{ file_name: filename, checksum: { sha256sum: digest } }],
        },
      },
    });
  };
  assert.equal(await mariadbChecksum(v, windows, read), digest);
  await assert.rejects(
    mariadbChecksum("11.8.9", windows, read),
    /cannot verify SHA-256/,
  );
});
test(
  "missing MariaDB checksum stops before transfer and mismatch stops before extraction",
  { skip: !supported().mariadb },
  async (t) => {
    const dir = temp(t);
    let downloads = 0,
      extracts = 0;
    const i = new Installer({
      dir,
      read: async () => {
        throw Error("HTTP 404");
      },
      get: async (_, dest) => {
        downloads++;
        fs.writeFileSync(dest, "bad");
        return other;
      },
    });
    i.extract = async () => {
      extracts++;
    };
    await assert.rejects(i.install(v), /cannot verify SHA-256/);
    assert.equal(downloads, 0);
    i.read = async () => digest + "  " + path.basename(mariadbPlan(v).rel);
    await assert.rejects(i.install(v), /SHA-256/);
    assert.equal(downloads, 1);
    assert.equal(extracts, 0);
    assert.deepEqual(fs.readdirSync(dir), []);
  },
);
test(
  "MariaDB failed repair leaves the active tree, manifest and database unchanged",
  { skip: !supported().mariadb },
  async (t) => {
    const dir = temp(t);
    const i = new Installer({
      dir,
      read: async () => digest + "  " + path.basename(mariadbPlan(v).rel),
      get: async () => digest,
    });
    const server = mariadbPlan(v).exe;
    put(dir, "data/example", "data");
    i.extract = async (_file, tmp) => {
      put(tmp, server, "original");
      put(
        tmp,
        win ? "bin/mariadb-install-db.exe" : "scripts/mariadb-install-db",
      );
      return tmp;
    };
    await i.install(v);
    i.activate(v);
    i.extract = async (_file, tmp) => {
      put(tmp, server, "incomplete");
      return tmp;
    };
    await assert.rejects(i.install(v, 0, 100, { force: true }), /MariaDB/);
    assert.equal(
      fs.readFileSync(path.join(dir, i.active().dir, server), "utf8"),
      "original",
    );
    assert.throws(() => i.remove(v));
    assert.equal(
      fs.readFileSync(path.join(dir, "data/example"), "utf8"),
      "data",
    );
  },
);
test("directory swap rolls back a failed manifest write", (t) => {
  const dir = temp(t),
    old = path.join(dir, "old"),
    next = path.join(dir, "next");
  put(old, "file", "old");
  put(next, "file", "new");
  assert.throws(
    () =>
      replaceDirectory(next, old, () => {
        throw Error("disk full");
      }),
    /disk full/,
  );
  assert.equal(fs.readFileSync(path.join(old, "file"), "utf8"), "old");
  assert.equal(fs.readFileSync(path.join(next, "file"), "utf8"), "new");
});
test("Node default persists, exact service pins win, and removing an overlay exposes its bundle", async (t) => {
  const dir = temp(t),
    root = path.join(dir, "user"),
    bundledRoot = path.join(dir, "app");
  const old = "22.9.0",
    latest = "22.10.0";
  nodeFixture(root, old);
  nodeFixture(bundledRoot, latest);
  const r = new NodeRuntimes(root, { bundledRoot });
  assert.equal(r.resolve("auto").version, latest);
  await r.manage("select", old);
  const again = new NodeRuntimes(root, { bundledRoot });
  assert.equal(again.resolve("auto").version, old);
  assert.equal(again.resolve(latest).version, latest);
  assert.throws(() => again.remove(old), /different default/);
  again.select("system");
  assert.equal(again.resolve("auto"), null);
  await again.manage("remove", old);
  assert.throws(() => again.remove(latest), /user-installed/);
  nodeFixture(root, latest);
  again.select(latest);
  again.remove(latest);
  assert.ok(again.resolve("auto").node.startsWith(bundledRoot));
  assert.throws(() => again.remove("../app"));
  assert.throws(() => again.select("missing"));
  await assert.rejects(again.manage("invalid", latest));
});
test("running auto services keep their original version protected after switching defaults", async (t) => {
  const root = temp(t),
    version = "22.9.0";
  const p = new Projects({ root, port: 8080 });
  const r = new NodeRuntimes(root, { inUse: (v) => p.runtimeInUse(v) });
  nodeFixture(root, version);
  p.jobs.set("app", {
    state: "starting",
    children: new Map(),
    runtimes: new Set([r.resolve("auto").version]),
  });
  r.select("system");
  assert.throws(() => r.remove(version), /Stop projects/);
  await assert.rejects(r.manage("reinstall", version), /Stop projects/);
  p.jobs.get("app").state = "stopped";
  r.remove(version);
  assert.deepEqual(r.versions(), []);
});
test("Node check filters incompatible builds and prereleases, compares numerically and caches", async (t) => {
  const root = temp(t);
  nodeFixture(root, "22.9.0");
  const files = [
    "linux-x64",
    "win-x64-zip",
    "osx-arm64-tar",
    "osx-x64-tar",
    "linux-arm64",
    "win-arm64-zip",
  ];
  let calls = 0;
  const r = new NodeRuntimes(root, {
    fetch: async () => {
      calls++;
      const rows = ["v24.0.0", "v22.9.0", "v22.10.0", "v26.0.0-rc.1"].map(
        (version) => ({
          version,
          files,
          npm: "10",
          lts: "LTS",
        }),
      );
      return JSON.stringify([
        ...rows,
        { version: "v22.11.0", files: ["src"], npm: "10" },
      ]);
    },
  });
  assert.deepEqual(
    (await r.releases()).map((x) => x.version),
    ["24.0.0", "22.10.0", "22.9.0"],
  );
  assert.equal(r.currentUpdate(), "22.10.0");
  await r.releases();
  assert.equal(calls, 1);
  await r.releases(true);
  assert.equal(calls, 2);
});
test("Node repair verifies hash, preserves the old runtime on failure and blocks concurrent writes", async (t) => {
  const root = temp(t),
    version = "22.9.0";
  nodeFixture(root, version);
  const suffix = win ? ".zip" : ".tar.gz";
  const name =
    "node-v" +
    version +
    "-" +
    (win ? "win" : process.platform) +
    "-" +
    process.arch +
    suffix;
  const r = new NodeRuntimes(root, {
    fetch: async () => digest + "  " + name,
    get: async () => other,
  });
  const task = r.install(version, { force: true });
  assert.throws(() => r.remove(version), /already running/);
  await assert.rejects(task, /SHA-256/);
  assert.equal(r.resolve(version).version, version);
  assert.deepEqual(fs.readdirSync(root), [version]);
});

test(
  "MariaDB switches sources only after transfer errors, keeping the requested package",
  { skip: !!process.env.JSADMIN_MARIADB_BASE },
  async () => {
    const { downloadMaria } = require("../lib/installer");
    const calls = [];
    const hash = await downloadMaria(
      v,
      windows,
      "unused",
      null,
      async (url) => {
        calls.push(url);
        if (calls.length === 1) throw Error("connection closed");
        return digest;
      },
    );
    assert.equal(hash, digest);
    assert.deepEqual(calls, [
      "https://downloads.mariadb.org/rest-api/mariadb/" + v + "/" + filename,
      "https://archive.mariadb.org/mariadb-" + v + "/" + windows.rel,
    ]);
  },
);

test("Portal and desktop share the Node preference and version removal rules", async (t) => {
  const { createControlServer } = require("../lib/control-server");
  const net = require("node:net");
  const port = await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
  const root = temp(t),
    runtimes = new NodeRuntimes(root);
  nodeFixture(root, "22.10.0");
  const control = createControlServer({
    port,
    log: () => { },
    extensions: { runtimes },
  });
  await control.start();
  t.after(() => control.stop());
  const { origin, hash } = new URL(control.url);
  for (const file of ["runtime-manager.js", "runtime-manager.css"])
    assert.equal((await fetch(origin + "/portal/" + file)).status, 200);
  const post = (action, version) =>
    fetch(origin + "/portal/api/tools/runtime-" + action, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + hash.slice(1),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ version }),
    });
  assert.equal((await post("select", "22.10.0")).status, 200);
  assert.equal(runtimes.selected, "22.10.0");
  assert.equal((await post("remove", "22.10.0")).status, 400);
  assert.equal((await post("select", "auto")).status, 200);
  assert.equal((await post("remove", "22.10.0")).status, 200);
  assert.deepEqual(runtimes.versions(), []);
});

const { checkNode, duringMaintenance } = require("../lib/maintenance");
const { snapshot, restore, snapshots } = require("../lib/db-recovery");
const { MariaDb } = require("../lib/mariadb");

test("patch snapshots verify contents, retain current data and reject incomplete copies", async t => {
  const dataRoot = temp(t);
  const db = new MariaDb({ dataRoot, settings: {}, resolveBase: () => ({version:v}) });
  const file = path.join(db.dataDir, "mysql", "table");
  put(db.dataDir, "mysql/table", "original");
  db.writeState({version:v});
  db.proc = {};
  await assert.rejects(snapshot(db, "before-11.8.11"), /Stop MariaDB/);
  db.proc = null;
  const copy = await snapshot(db, "before-11.8.11");
  fs.writeFileSync(file, "later");
  await assert.rejects(restore(db, "../data", () => {}), /Invalid/);
  await assert.rejects(restore(db, copy.id, () => { throw Error("missing runtime"); }), /missing runtime/);
  assert.equal(fs.readFileSync(file, "utf8"), "later");
  db.start = async () => { throw Error("could not start"); };
  await assert.rejects(restore(db, copy.id, () => {}, { restart: true }), /could not start/);
  assert.equal(fs.readFileSync(file, "utf8"), "later");
  assert.equal(snapshots(db).length, 1);
  await restore(db, copy.id, version => assert.equal(version, v));
  assert.equal(fs.readFileSync(file, "utf8"), "original");
  const undo = snapshots(db).find(row => row.reason === "before-restore");
  await restore(db, undo.id, () => {});
  assert.equal(fs.readFileSync(file, "utf8"), "later");
  put(db.backupsDir, copy.id + "/data/mysql/table", "modified");
  await assert.rejects(restore(db, copy.id, () => {}), /checksum/);
  assert.equal(fs.readFileSync(file, "utf8"), "later");
});

test("Node rollback persists across restarts and checks only affected services", async t => {
  const dir = temp(t), root = path.join(dir, "runtimes"), site = path.join(dir, "site");
  nodeFixture(root, "20.19.0");
  nodeFixture(root, "22.10.0");
  const r = new NodeRuntimes(root);
  r.select("20.19.0");
  const again = new NodeRuntimes(root);
  assert.equal(again.previous, "22.10.0");
  const service = { role: "app", runtime: "auto", dir: "." };
  put(site, "package.json", JSON.stringify({ engines: { node: "^20.0.0 || >=23" } }));
  const projects = { scan: () => [{id:"site",dir:site,config:{services:[service]}}] };
  await assert.rejects(checkNode(projects, again, "rollback"), /site.*requires/);
  await checkNode(projects, again, "select", "20.19.0");
  service.runtime = "20.19.0";
  await checkNode(projects, again, "rollback");
  await again.manage("rollback");
  assert.equal(new NodeRuntimes(root).effective(), "22.10.0");
  assert.equal(again.previous, "20.19.0");
});

test("maintenance pauses only shared traffic and honors manual stop", async t => {
  const root = temp(t);
  put(root, "site/index.html", "hello");
  const p = new Projects({root,port:8080});
  const socket = require("node:net").createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  await p.website.open(p, "site", "127.0.0.1", port, []);
  t.after(() => p.stopAll());
  const url = p.website.status().url;
  const status = async () => (await fetch(url,{headers:{connection:"close"}})).status;
  assert.equal(await status(), 200);
  await assert.rejects(duringMaintenance(p, async () => {
    assert.equal(await status(), 503);
    await assert.rejects(p.start("site"), /Maintenance/);
    throw Error("cancel");
  }), /cancel/);
  assert.equal(await status(), 200);
  await duringMaintenance(p, async () => p.website.close());
  assert.equal(p.website.status(), null);
});
