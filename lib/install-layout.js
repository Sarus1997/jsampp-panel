"use strict";
const fs = require("node:fs");
const path = require("node:path");
function inside(parent, child) {
  const r = path.relative(path.resolve(parent), path.resolve(child));
  return (
    r === "" ||
    (!path.isAbsolute(r) && r !== ".." && !r.startsWith(".." + path.sep))
  );
}
function canonical(p) {
  p = path.resolve(p);
  if (fs.existsSync(p)) return fs.realpathSync(p);
  const parent = path.dirname(p);
  return parent === p ? p : path.join(canonical(parent), path.basename(p));
}
function assertDataLocation(p, install) {
  if (typeof p !== "string" || !path.isAbsolute(p))
    throw Error("Data location must be absolute");
  if (install && inside(canonical(install), canonical(p)))
    throw Error(
      "Data is inside the installed application. Close JSAMPP and copy it to Documents/JSAdmin before upgrading; do not uninstall the old copy.",
    );
  return p;
}
function assertWebRoot(web, data, install, privateRoots = []) {
  assertDataLocation(web, install);
  const w = canonical(web),
    d = canonical(data);
  for (const root of privateRoots) {
    const p = canonical(root);
    if (inside(w, p) || inside(p, w))
      throw Error("Web root overlaps application settings");
  }
  if (inside(w, d))
    throw Error("Web root must not contain the workspace data directory");
  for (const name of [
    "mariadb",
    "runtime",
    "node-runtimes",
    "local-ca",
    "backups",
    "plugins",
    "logs",
    "config",
  ]) {
    const p = canonical(path.join(d, name));
    if (inside(p, w) || inside(w, p))
      throw Error("Web root overlaps private data: " + name);
  }
  return web;
}
function copySamples(src, dst) {
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name),
      to = path.join(dst, name);
    const st = fs.lstatSync(from);
    if (st.isSymbolicLink()) throw Error("Unexpected sample symlink");
    if (st.isDirectory()) {
      fs.mkdirSync(to);
      copySamples(from, to);
    } else if (st.isFile())
      fs.writeFileSync(to, fs.readFileSync(from), { flag: "wx" });
  }
}
function initialDataRoot(userDir, fallback) {
  let value;
  try {
    value = fs.readFileSync(path.join(userDir, "initial-data-dir.txt"), "utf16le")
      .replace(/^\uFEFF/, "");
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
  if (!path.isAbsolute(value) || path.parse(value).root === path.normalize(value))
    throw Error("Invalid JSAMPP data folder. Run Setup again and choose a folder.");
  return value;
}
function prepareLayout(
  settings,
  { defaultRoot, installRoot, samples, privateRoots = [] },
) {
  settings.dataRoot = assertDataLocation(
    settings.dataRoot || defaultRoot,
    installRoot,
  );
  settings.root = assertWebRoot(
    settings.root || path.join(settings.dataRoot, "htdocs"),
    settings.dataRoot,
    installRoot,
    privateRoots,
  );
  fs.mkdirSync(settings.dataRoot, { recursive: true });
  if (!fs.existsSync(settings.root)) {
    fs.mkdirSync(settings.root, { recursive: true });
    if (samples) copySamples(samples, settings.root);
  }
  return settings;
}
function atomicJson(file, value) {
  const tmp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
module.exports = {
  inside,
  initialDataRoot,
  assertDataLocation,
  assertWebRoot,
  prepareLayout,
  atomicJson,
};
