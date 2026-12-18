"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { atomicJson } = require("./install-layout");
const { VERSION_RE } = require("./installer");
const idPattern = /^snapshot-[a-f0-9-]{36}$/;
const directory = dir => fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory();

function offline(db) {
  if (db.proc || db.starting) throw Error("Stop MariaDB before copying database files.");
}

function manifest(db, id) {
  if (typeof id !== "string" || !idPattern.test(id)) throw Error("Invalid snapshot");
  const dir = path.join(db.backupsDir, id);
  const file = path.join(dir, "snapshot.json");
  if (!directory(db.backupsDir) || !directory(dir) || !fs.lstatSync(file)?.isFile())
    throw Error("Missing snapshot");
  const meta = JSON.parse(fs.readFileSync(file, "utf8"));
  if (meta.id !== id || !VERSION_RE.test(meta.version) || !/^[a-f0-9]{64}$/.test(meta.digest) ||
      !Number.isFinite(Date.parse(meta.created)) || !directory(path.join(dir, "data")))
    throw Error("Invalid snapshot metadata");
  return meta;
}

function snapshots(db) {
  if (!directory(db.backupsDir)) return [];
  return fs.readdirSync(db.backupsDir).flatMap(id => {
    try {
      const { version, created, reason } = manifest(db, id);
      return [{ id, version, created, reason }];
    } catch { return []; } // Exclude incomplete copies and scheduled SQL dumps.
  }).sort((a, b) => b.created.localeCompare(a.created));
}

async function inventory(root) {
  if (!directory(root) || !directory(path.join(root, "mysql"))) throw Error("Incomplete MariaDB data folder");
  const hash = createHash("sha256");
  let bytes = 0;
  async function walk(dir) {
    for (const name of (await fs.promises.readdir(dir)).sort()) {
      const file = path.join(dir, name);
      const stat = await fs.promises.lstat(file);
      if (!stat.isDirectory() && !stat.isFile()) throw Error("Unsupported link or special file: " + name);
      hash.update(JSON.stringify([path.relative(root, file), stat.isDirectory() ? null : stat.size]));
      if (stat.isDirectory()) await walk(file);
      else {
        bytes += stat.size;
        for await (const block of fs.createReadStream(file)) hash.update(block);
      }
    }
  }
  await walk(root);
  return { digest: hash.digest("hex"), bytes };
}

async function verifiedCopy(src, dest, expected) {
  const { bavail, bsize } = fs.statfsSync(path.dirname(dest));
  if (bavail * bsize < expected.bytes * 1.1 + 64 * 1024 ** 2) throw Error("Insufficient disk space for MariaDB copy.");
  await fs.promises.cp(src, dest, { recursive: true, force: false, errorOnExist: true });
  if ((await inventory(dest)).digest !== expected.digest) throw Error("MariaDB snapshot checksum mismatch.");
}

function allocate(db) {
  const id = "snapshot-" + randomUUID();
  fs.mkdirSync(db.backupsDir, { recursive: true, mode: 0o700 });
  if (!directory(db.backupsDir)) throw Error("Invalid backup folder");
  const dir = path.join(db.backupsDir, id);
  fs.mkdirSync(dir, { mode: 0o700 });
  return { id, dir, data: path.join(dir, "data") };
}

async function snapshot(db, reason) {
  offline(db);
  if (!db.initialized()) {
    if (fs.existsSync(db.dataDir) && fs.readdirSync(db.dataDir).length) throw Error("Unrecognized MariaDB data. Update cancelled.");
    return null;
  }
  const version = db.readState()?.version || db.version();
  if (!VERSION_RE.test(version)) throw Error("Unknown MariaDB data version.");
  const data = await inventory(db.dataDir);
  const slot = allocate(db);
  await verifiedCopy(db.dataDir, slot.data, data);
  const meta = { id: slot.id, version, reason, created: new Date().toISOString(), ...data };
  atomicJson(path.join(slot.dir, "snapshot.json"), meta);
  return meta;
}

// Never overlay files onto a live data directory. Retain the displaced data
// until the new data and runtime have both been selected successfully.
async function restore(db, id, activate, { recovery = false, restart = false } = {}) {
  offline(db);
  const meta = manifest(db, id);
  const source = path.join(db.backupsDir, id, "data");
  const parent = path.dirname(db.dataDir);
  const stage = path.join(parent, "restore-" + randomUUID());
  const marker = path.join(parent, "restore-in-progress.json");
  const before = db.readState();
  const previous = db.version();
  const exists = fs.existsSync(db.dataDir);
  let saved, moved = false, placed = false, marked = false;
  try {
    if ((await inventory(source)).digest !== meta.digest) throw Error("MariaDB snapshot checksum mismatch.");
    await verifiedCopy(source, stage, meta);
    if (exists) {
      if (!directory(db.dataDir)) throw Error("Invalid data folder");
      saved = allocate(db);
      if (!recovery) {
        const version = before?.version || previous;
        if (!VERSION_RE.test(version)) throw Error("Unknown current data version");
        const data = await inventory(db.dataDir);
        atomicJson(path.join(saved.dir, "snapshot.json"), {
          id: saved.id, version, reason: "before-restore", created: new Date().toISOString(), ...data,
        });
      }
    }
    offline(db);
    atomicJson(marker, { id, saved: saved?.id });
    marked = true;
    if (exists) { fs.renameSync(db.dataDir, saved.data); moved = true; }
    fs.renameSync(stage, db.dataDir);
    placed = true;
    activate(meta.version);
    atomicJson(db.stateFile, { version: meta.version, restoredFrom: id });
    fs.unlinkSync(marker);
    if (restart) await db.start();
    return meta;
  } catch (error) {
    // A failed launch must have exited before files can be moved back.
    if (placed && (db.proc || db.starting)) throw Error("MariaDB has not exited. Previous files retained in " + saved?.dir);
    if (placed) {
      atomicJson(marker, { id, saved: saved?.id });
      fs.renameSync(db.dataDir, stage);
    }
    if (moved) fs.renameSync(saved.data, db.dataDir);
    if (placed && previous) activate(previous);
    if (placed && before) atomicJson(db.stateFile, before);
    if (placed && !before) fs.rmSync(db.stateFile, { force: true });
    if (marked) fs.rmSync(marker, { force: true });
    throw error;
  } finally {
    if (fs.existsSync(stage)) await fs.promises.rm(stage, { recursive: true, force: true });
  }
}
module.exports = { snapshots, snapshot, restore, manifest };
