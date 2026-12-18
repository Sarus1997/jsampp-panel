'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { inside } = require('./projects');

function active(projects, id) {
  const job = projects.jobs.get(id);
  return !!job && (job.cleaning || job.children.size > 0 ||
    ['starting', 'running', 'stopping'].includes(job.state));
}

// Only offer generated directories directly under a package, and individual logs.
function candidate(relative, directory, packages) {
  const parent = path.dirname(relative);
  const name = path.basename(relative);
  if (directory) {
    return packages.has(parent) && ['node_modules', '.next', '.cache'].includes(name);
  }
  if (!name.endsWith('.log')) return false;
  return packages.has(parent) ||
    (path.basename(parent) === 'logs' && packages.has(path.dirname(parent)));
}

async function inspect(project) {
  const packages = new Set(['.', ...project.config.services.map(service => path.normalize(service.dir))]);
  const sources = [...packages];
  if (project.config.publicDir) sources.push(project.config.publicDir);
  const items = [];
  let incomplete = false;

  async function walk(dir, target = null) {
    let bytes = 0;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const packageHere = entries.some(entry => entry.name === 'package.json' && entry.isFile());
    const parent = path.relative(project.dir, dir) || '.';
    if (!packageHere) packages.delete(parent);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      const relative = path.relative(project.dir, file);
      const selectable = !target && candidate(relative, entry.isDirectory(), packages);
      const item = selectable ? { key: randomUUID(), relative } : target;
      if (item && /^(?:\.git|\.env|ibdata\d+)$|\.(?:sqlite3?|db|ibd|frm|sql(?:\.gz)?)$/i.test(entry.name)) {
        item.protected = true;
      }
      try {
        const stat = await fs.lstat(file);
        if (stat.isSymbolicLink()) continue;
        const size = stat.isDirectory() ? await walk(file, item) : stat.size;
        bytes += size;
        if (selectable && size && !item.protected && (stat.isDirectory() || stat.isFile())) {
          if (sources.some(source => inside(file, path.join(project.dir, source)))) continue;
          items.push({ ...item, bytes: size, dev: stat.dev,
            ino: stat.ino, modified: stat.mtimeMs, directory: stat.isDirectory() });
        }
      } catch {
        incomplete = true;
      }
    }
    return bytes;
  }

  const bytes = await walk(project.dir).catch(() => {
    incomplete = true;
    return 0;
  });
  return { bytes, incomplete, items };
}

class ProjectStorage {
  constructor() {
    this.targets = new Map();
    this.busy = false;
  }

  async scan(projects) {
    if (this.busy) throw Error('Storage operation in progress');
    this.busy = true;
    this.targets.clear();
    try {
      const rows = [];
      for (const project of projects.scan()) {
        const { bytes, incomplete, items } = await inspect(project);
        const running = active(projects, project.id);
        const locked = running || incomplete || !!project.error;
        if (!locked) {
          for (const item of items) {
            this.targets.set(item.key, { ...item, project: project.id, root: projects.root });
          }
        }
        rows.push({
          name: project.id, bytes, running, incomplete: incomplete || !!project.error,
          items: items.map(({ key, relative, bytes }) => ({ key, relative, bytes })),
        });
      }
      return { root: projects.root, rows: rows.sort((a, b) => b.bytes - a.bytes) };
    } finally {
      this.busy = false;
    }
  }

  async clean(projects, keys) {
    if (this.busy) throw Error('Storage operation in progress');
    if (!Array.isArray(keys) || !keys.length || keys.length > this.targets.size) {
      throw Error('Invalid selection');
    }
    const targets = [...new Set(keys)].map(key => this.targets.get(key));
    if (targets.some(item => !item || item.root !== projects.root)) throw Error('Scan again');
    this.targets.clear();
    this.busy = true;
    const failed = [];
    let removed = 0;
    try {
      const current = new Map(projects.scan().map(project => [project.id, project]));
      const checked = new Map();
      for (const item of targets) projects.storageLocks.add(item.project);
      // Native realpath expands Windows 8.3 names. Resolve the root the same way
      // while keeping the project and its descendants subject to link checks.
      const realRoot = await fs.realpath(projects.root);
      for (const item of targets) {
        const project = current.get(item.project);
        try {
          if (!project || project.error || active(projects, item.project)) throw Error('Unavailable');
          if (!checked.has(item.project)) {
            const { items, incomplete } = await inspect(project);
            checked.set(item.project, new Map(incomplete ? [] : items.map(entry => [entry.relative, entry])));
          }
          const fresh = checked.get(item.project).get(item.relative);
          if (!fresh || fresh.bytes !== item.bytes) throw Error('Contents changed');
          const file = path.join(project.dir, item.relative);
          const expected = path.join(realRoot, project.id, item.relative);
          const actual = await fs.realpath(file);
          const stat = await fs.lstat(file);
          if (!inside(projects.root, file) || !inside(project.dir, file) ||
              path.relative(expected, actual) !== '' || stat.isSymbolicLink() ||
              stat.dev !== item.dev || stat.ino !== item.ino || stat.mtimeMs !== item.modified ||
              (!item.directory && stat.size !== item.bytes) ||
              stat.isDirectory() !== item.directory) throw Error('Changed');
          await fs.rm(file, { recursive: item.directory, maxRetries: 2 });
          removed += item.bytes;
        } catch {
          failed.push(path.join(item.project, item.relative));
        }
      }
      return { removed, failed };
    } finally {
      for (const item of targets) projects.storageLocks.delete(item.project);
      this.busy = false;
    }
  }
}

module.exports = { ProjectStorage };
