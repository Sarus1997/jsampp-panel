"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Projects } = require("../lib/projects");
const { ProjectStorage } = require("../lib/project-storage");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "demo");
  function put(name, content = "test") {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  put("package.json", JSON.stringify({ scripts: { start: "node server.js" } }));
  put("server.js");
  put("node_modules/pkg/file.js");
  put(".next/cache/a");
  put(".cache/a");
  put("logs/debug.log");
  put("logs/notes.txt");
  put("data/store.sqlite");
  put("data/mariadb/error.log");
  return {
    root,
    dir,
    put,
    projects: new Projects({ root, port: 8080 }),
    storage: new ProjectStorage(),
  };
}

test("storage sizes and removes only selected generated files", async (t) => {
  const { projects, storage, dir } = setup(t);
  const {
    rows: [row],
  } = await storage.scan(projects);
  assert.equal(
    row.bytes,
    8 * 4 + fs.statSync(path.join(dir, "package.json")).size,
  );
  assert.deepEqual(row.items.map((item) => item.relative).sort(), [
    ".cache",
    ".next",
    path.join("logs", "debug.log"),
    "node_modules",
  ]);
  const keys = row.items
    .filter((item) => item.relative !== "node_modules")
    .map((item) => item.key);
  await assert.rejects(storage.clean(projects, ["../server.js"]));
  assert.deepEqual(await storage.clean(projects, keys), {
    removed: 12,
    failed: [],
  });
  assert.equal((await storage.scan(projects)).rows[0].bytes, row.bytes - 12);
  for (const file of [
    "server.js",
    "data/store.sqlite",
    "data/mariadb/error.log",
    "logs/notes.txt",
    "node_modules/pkg/file.js",
  ]) {
    assert.ok(fs.existsSync(path.join(dir, file)));
  }
  await assert.rejects(storage.clean(projects, keys));
});

test("cleanup accepts a root alias that realpath expands", async (t) => {
  const { root, projects, storage, dir } = setup(t);
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-alias-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  // Model a workspace whose stored path differs from the native realpath.
  const alias = path.join(parent, "workspace");
  fs.symlinkSync(root, alias, "junction");
  projects.root = alias;
  const {
    rows: [row],
  } = await storage.scan(projects);
  const keys = row.items
    .filter((item) => item.relative !== "node_modules")
    .map((item) => item.key);
  assert.deepEqual(await storage.clean(projects, keys), {
    removed: 12,
    failed: [],
  });
  assert.equal(fs.existsSync(path.join(dir, "logs", "debug.log")), false);
  assert.ok(fs.existsSync(path.join(dir, "data", "store.sqlite")));
});

test("cleanup rechecks project state, and start is blocked during cleanup", async (t) => {
  const { projects, storage } = setup(t);
  const {
    rows: [row],
  } = await storage.scan(projects);
  projects.jobs.set("demo", { state: "starting", children: new Map() });
  assert.equal((await storage.clean(projects, [row.items[0].key])).removed, 0);
  const running = (await storage.scan(projects)).rows[0];
  assert.equal(running.running, true);
  await assert.rejects(storage.clean(projects, [running.items[0].key]));
  projects.jobs.clear();
  const stopped = (await storage.scan(projects)).rows[0];
  const cleaning = storage.clean(projects, [stopped.items[0].key]);
  await assert.rejects(projects.start("demo"), /cleanup/);
  await cleaning;
  assert.equal(projects.storageLocks.size, 0);
});

test("cleanup rejects stale entries and skips linked directories", async (t) => {
  const { projects, storage, dir, put } = setup(t);
  const {
    rows: [row],
  } = await storage.scan(projects);
  const target = path.join(dir, ".cache");
  fs.renameSync(target, path.join(dir, "saved"));
  fs.symlinkSync(path.join(dir, "data"), target, "junction");
  put("logs/debug.log", "new data");
  const keys = row.items.filter(
    (item) => item.relative === ".cache" || item.relative.endsWith(".log"),
  );
  const result = await storage.clean(
    projects,
    keys.map((item) => item.key),
  );
  assert.equal(result.failed.length, 2);
  assert.equal(
    (await storage.scan(projects)).rows[0].items.some(
      (item) => item.relative === ".cache",
    ),
    false,
  );
  assert.ok(fs.existsSync(path.join(dir, "data/store.sqlite")));
});

test("storage protects database files inside a generated directory", async (t) => {
  const { projects, storage, put } = setup(t);
  const before = (await storage.scan(projects)).rows[0];
  put(".cache/local.sqlite");
  put(".next/data/table.ibd");
  const key = before.items.find((item) => item.relative === ".next").key;
  assert.equal((await storage.clean(projects, [key])).failed.length, 1);
  const {
    rows: [row],
  } = await storage.scan(projects);
  assert.ok(!row.items.some((item) => item.relative.startsWith(".")));
});
