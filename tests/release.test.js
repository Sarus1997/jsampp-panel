"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {
  prepareLayout,
  initialDataRoot,
  assertDataLocation,
  atomicJson,
} = require("../lib/install-layout");
const { releaseStatus, newer } = require("../lib/release-status");
const { NodeRuntimes } = require("../lib/node-runtimes");
const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-release-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
test("first launch seeds once and preserves existing projects and database", (t) => {
  const d = tmp(t),
    data = path.join(d, "data"),
    sample = path.join(d, "sample"),
    install = path.join(d, "app");
  fs.mkdirSync(sample);
  fs.mkdirSync(install);
  fs.writeFileSync(path.join(sample, "index.html"), "sample");
  const s = {};
  prepareLayout(s, {
    defaultRoot: data,
    installRoot: install,
    samples: sample,
  });
  fs.writeFileSync(path.join(s.root, "index.html"), "user content");
  fs.writeFileSync(path.join(data, "db.sql"), "user db");
  prepareLayout(s, {
    defaultRoot: path.join(d, "other"),
    installRoot: install,
    samples: sample,
  });
  assert.equal(
    fs.readFileSync(path.join(s.root, "index.html"), "utf8"),
    "user content",
  );
  assert.equal(fs.readFileSync(path.join(data, "db.sql"), "utf8"), "user db");
  assert.throws(
    () => assertDataLocation(path.join(install, "data"), install),
    /inside/,
  );
  assert.throws(() => assertDataLocation("relative", install), /absolute/);
});
test("settings writes preserve valid JSON", (t) => {
  const d = tmp(t),
    f = path.join(d, "settings.json");
  atomicJson(f, { a: 1 });
  atomicJson(f, { a: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(f)), { a: 2 });
  assert.deepEqual(fs.readdirSync(d), ["settings.json"]);
});
test("stable release checker validates repository and ignores prereleases", async () => {
  assert.equal(newer("v2.10.0", "2.9.0"), true);
  assert.equal(newer("v2.5.0-beta", "2.4.0"), false);
  assert.equal((await releaseStatus("2.5.0", {})).configured, false);
  const fake = async (url) => {
    assert.equal(
      url,
      "https://api.github.com/repos/owner/repo/releases/latest",
    );
    return { ok: true, json: async () => ({ tag_name: "v2.6.0" }) };
  };
  assert.equal(
    (await releaseStatus("2.5.0", { repository: "owner/repo" }, fake))
      .available,
    true,
  );
  await assert.rejects(
    releaseStatus("2.5.0", { repository: "owner/repo" }, async () => ({
      ok: true,
      json: async () => ({ tag_name: "v2.6.0", prerelease: true }),
    })),
    /Invalid/,
  );
});
test("managed runtime auto resolves bundled fallback, explicit system stays system", (t) => {
  const d = tmp(t),
    bundle = path.join(d, "bundle"),
    v = "22.22.0",
    dir = path.join(bundle, v),
    win = process.platform === "win32";
  const bin = path.join(dir, win ? "" : "bin"),
    npm = path.join(
      dir,
      win ? "node_modules/npm/bin" : "lib/node_modules/npm/bin",
    );
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(npm, { recursive: true });
  fs.writeFileSync(path.join(bin, win ? "node.exe" : "node"), "fixture");
  fs.writeFileSync(path.join(npm, "npm-cli.js"), "fixture");
  const r = new NodeRuntimes(path.join(d, "user"), { bundledRoot: bundle });
  assert.deepEqual(r.versions(), [v]);
  assert.equal(r.resolve("auto").bin, bin);
  assert.equal(r.resolve("system"), null);
});
test("online bootstrap pins GitHub tag and checks SHA-256 before execution", () => {
  const { source } = require("../scripts/online-installer");
  const { version, build } = require("../package.json");
  const filename = build.nsis.artifactName
    .replace("${version}", version)
    .replace("${arch}", "x64")
    .replace("${ext}", "exe");
  assert.equal(filename, `JSAMPP-Offline-${version}-x64.exe`);
  const opts = { repo: "owner/repo", version, filename, sha: "a".repeat(64) };
  const s = source(opts);
  assert.ok(s.includes(
    `https://github.com/owner/repo/releases/download/v${version}/${filename}`,
  ));
  assert.ok(s.indexOf("Get-FileHash") < s.indexOf("Start-Process"));
  assert.throws(() => source({ ...opts, repo: "owner/repo;bad" }), /Invalid/);
  assert.throws(() => source({ ...opts, sha: "bad" }), /Invalid/);
});
test("Windows release collection accepts both JSAMPP installers", {
  skip: process.platform !== "win32",
}, (t) => {
  const cwd = tmp(t);
  const { version } = require("../package.json");
  const names = ["Offline", "Online"].map(
    (kind) => `JSAMPP-${kind}-${version}-x64.exe`,
  );
  fs.mkdirSync(path.join(cwd, "dist"));
  for (const name of names) fs.writeFileSync(path.join(cwd, "dist", name), "");
  require("node:child_process").execFileSync(
    process.execPath, [require.resolve("../scripts/collect-release.js")], { cwd },
  );
  assert.deepEqual(fs.readdirSync(path.join(cwd, "release-assets")).sort(), names);
});
test("web root cannot expose workspace data or private runtime directories", (t) => {
  const { assertWebRoot } = require("../lib/install-layout");
  const d = tmp(t),
    data = path.join(d, "data");
  fs.mkdirSync(data);
  assert.throws(() => assertWebRoot(d, data, null), /workspace data/);
  assert.throws(
    () => assertWebRoot(path.join(data, "mariadb", "data"), data, null),
    /private data/,
  );
  assert.equal(
    assertWebRoot(path.join(data, "htdocs"), data, null),
    path.join(data, "htdocs"),
  );
});

test("Windows setup accepts Unicode folders and rejects relative paths and drive roots", (t) => {
  const d = tmp(t), file = path.join(d, "initial-data-dir.txt");
  const data = path.join(d, "ข้อมูล JSAMPP");
  assert.equal(initialDataRoot(d, "default"), "default");
  for (const value of [data, "\uFEFF" + data]) {
    fs.writeFileSync(file, value, "utf16le");
    assert.equal(initialDataRoot(d, "default"), data);
  }
  for (const value of ["../bad", path.parse(d).root]) {
    fs.writeFileSync(file, value, "utf16le");
    assert.throws(() => initialDataRoot(d, "default"), /Invalid/);
  }
});
