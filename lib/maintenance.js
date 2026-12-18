"use strict";
const fs = require("node:fs");
const path = require("node:path");
const semver = require("semver");
const { safePath, nextInfo } = require("./projects");

// Check only services that will use this runtime. Pinned projects keep their versions.
async function checkNode(projects, runtimes, action, version) {
  if (action === "remove") return;
  let target = action === "rollback" ? runtimes.previous : version;
  if (target === "auto") target = runtimes.versions()[0] || "system";
  if (!target) throw Error("No previous Node.js version available.");
  const managed = target;
  if (target === "system") target = (await runtimes.status()).system;
  if (!semver.valid(target)) throw Error("Node.js runtime not found: " + target);
  const auto = action === "select" || action === "rollback" ||
    (runtimes.selected === "auto" && (!runtimes.versions().length || semver.gte(target, runtimes.versions()[0]))) ||
    runtimes.selected === managed;
  const issues = [];
  for (const p of projects.scan()) {
    if (p.error) continue;
    for (const s of p.config.services) {
      if (s.runtime === "auto" ? !auto : s.runtime !== managed) continue;
      const dir = safePath(p.dir, s.dir);
      const pkg = JSON.parse(fs.readFileSync(safePath(dir, "package.json"), "utf8"));
      for (const range of [pkg.engines?.node, nextInfo(p.dir, dir).engine]) {
        if (range && !semver.satisfies(target, range))
          issues.push(p.id + "/" + s.role + " requires Node.js " + range);
      }
    }
  }
  if (issues.length) throw Error("Incompatible Node.js " + target + ": " + issues.join("; "));
}

async function duringMaintenance(projects, task) {
  const site = projects?.website;
  if (projects) {
    if (projects.maintenance) throw Error("Maintenance in progress.");
    projects.maintenance = true;
  }
  if (site) {
    site.paused = true;
    site.current?.server.closeAllConnections();
  }
  try {
    return await task();
  } finally {
    if (site) site.paused = false;
    if (projects) projects.maintenance = false;
  }
}

module.exports = { checkNode, duringMaintenance };
