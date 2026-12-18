'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const { download, fetchText } = require('./download');
const { atomicJson } = require('./install-layout');
const { checksumFor, replaceDirectory } = require('./verified-archive');

const valid = (v) => typeof v === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v);
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const win = process.platform === 'win32';
const platform = { win32: 'win', darwin: 'darwin', linux: 'linux' }[process.platform];
const arch = { x64: 'x64', arm64: 'arm64', ia32: 'x86' }[process.arch];
const target = win ? `win-${arch}-zip` : platform === 'darwin' ? `osx-${arch}-tar` : `linux-${arch}`;
const DEFAULT_NODE = '22.24.0';
const origin = 'https://nodejs.org/dist/';

function files(dir) {
  const bin = win ? dir : path.join(dir, 'bin');
  const node = path.join(bin, win ? 'node.exe' : 'node');
  const npm = path.join(dir, win ? 'node_modules/npm/bin/npm-cli.js' : 'lib/node_modules/npm/bin/npm-cli.js');
  if (
    fs.statSync(node, { throwIfNoEntry: false })?.isFile() &&
    fs.statSync(npm, { throwIfNoEntry: false })?.isFile()
  )
    return { bin, node, npm };
}

class NodeRuntimes {
  constructor(
    root,
    {
      fetch = fetchText,
      get = download,
      bundledRoot = null,
      inUse = () => false,
      onChange = () => {},
      onProgress = () => {},
    } = {},
  ) {
    Object.assign(this, { root, bundledRoot, fetch, get, inUse, onChange, onProgress });
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.preference = path.join(root, 'default.json');
    this.selected = 'auto';
    this.previous = null;
    if (fs.existsSync(this.preference)) {
      try {
        const { version, previous } = JSON.parse(fs.readFileSync(this.preference, 'utf8'));
        if (valid(previous) || previous === 'system') this.previous = previous;
        if (valid(version) || version === 'system') this.selected = version;
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        // Preserve a damaged preference file until the user picks a new default.
        console.warn('Invalid Node.js preference. Using auto.');
      }
    }
    this.pending = null;
    this.last = '';
    this.cache = null;
  }

  entries() {
    const all = new Map();
    for (const root of [this.bundledRoot, this.root]) {
      if (!root || !fs.existsSync(root)) continue;
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const version = entry.name;
        if (!entry.isDirectory() || !valid(version) || !files(path.join(root, version))) continue;
        const item = all.get(version) || { version, bundled: false, local: false };
        item[root === this.root ? 'local' : 'bundled'] = true;
        all.set(version, item);
      }
    }
    return [...all.values()].sort((a, b) => compare(b.version, a.version));
  }

  versions() {
    return this.entries().map((e) => e.version);
  }
  effective() {
    return this.selected === 'auto' ? this.versions()[0] || 'system' : this.selected;
  }

  resolve(v = 'system') {
    if (v === 'auto') v = this.effective();
    if (v === 'system') return null;
    if (!valid(v)) throw Error('Invalid Node version');
    for (const root of [this.root, this.bundledRoot]) {
      if (!root) continue;
      const dir = path.join(root, v);
      if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      const rt = files(dir);
      if (rt) return { ...rt, version: v };
    }
    throw Error('Install Node ' + v + ' first');
  }

  remember(selection, old, next) {
    const previous = old !== next ? old : this.previous;
    atomicJson(this.preference, { version: selection, previous });
    this.selected = selection;
    this.previous = previous;
  }

  select(v) {
    if (v !== 'auto' && v !== 'system') {
      if (!valid(v)) throw Error('Invalid Node version');
      this.resolve(v);
    }
    const next = v === 'auto' ? this.versions()[0] || 'system' : v;
    this.remember(v, this.effective(), next);
    this.onChange();
  }

  assertIdle(v) {
    if (!valid(v)) throw Error('Use an exact version such as 22.24.0');
    if (this.pending) throw Error('Runtime installation already running');
    if (this.inUse(v)) throw Error(`Stop projects using Node.js ${v} first`);
  }

  remove(v) {
    this.assertIdle(v);
    const item = this.entries().find((e) => e.version === v);
    if (!item?.local) throw Error('Only user-installed copies can be removed');
    if (this.selected === v && !item.bundled) throw Error('Select a different default first');
    fs.rmSync(path.join(this.root, v), { recursive: true, maxRetries: 3 });
    this.last = 'Removed local Node.js ' + v;
    this.onChange();
  }

  updateFor(version) {
    if (!valid(version)) return null;
    const next = this.cache?.releases.find((r) => r.version.split('.')[0] === version.split('.')[0]);
    return next && compare(next.version, version) > 0 ? next.version : null;
  }

  currentUpdate() {
    const current = this.effective();
    return this.updateFor(current === 'system' ? this.systemVersion : current);
  }

  async manage(action, version) {
    switch (action) {
      case 'install':
        return this.install(version);
      case 'reinstall':
        return this.install(version, { force: true });
      case 'rollback':
        if (!this.previous) throw Error('No previous Node.js version');
        return this.select(this.previous);
      case 'select':
        return this.select(version);
      case 'remove':
        return this.remove(version);
      default:
        throw Error('Unknown runtime action');
    }
  }

  async status() {
    let system = 'Unavailable';
    try {
      system = (
        await run(win ? 'node.exe' : 'node', ['--version'], { timeout: 4000, windowsHide: true })
      ).stdout.trim();
    } catch {}
    this.systemVersion = system.replace(/^v/, '');
    const entries = this.entries().map((e) => ({
      ...e,
      inUse: this.inUse(e.version),
      update: this.updateFor(e.version),
    }));
    const effective = this.effective();
    const current = effective === 'system' ? system.replace(/^v/, '') : effective;
    return {
      system,
      entries,
      installed: entries.map((e) => e.version),
      selected: this.selected,
      previous: this.previous,
      canRollback: this.previous === 'system' ? valid(this.systemVersion) :
        entries.some(e => e.version === this.previous && e.version !== effective),
      effective,
      update: this.updateFor(current),
      latestLts: this.cache?.releases.find((r) => r.lts)?.version || null,
      pending: this.pending,
      last: this.last,
    };
  }

  async releases(force = false) {
    if (!force && this.cache && Date.now() - this.cache.at < 600000) return this.cache.releases;
    if (this.checking) return this.checking;
    this.checking = (async () => {
      const data = JSON.parse(await this.fetch(origin + 'index.json'));
      const releases = data
        .filter(
          (r) =>
            typeof r.version === 'string' &&
            r.version.startsWith('v') &&
            valid(r.version.slice(1)) &&
            Array.isArray(r.files) &&
            r.files.includes(target) &&
            r.npm,
        )
        .map((r) => ({ version: r.version.slice(1), lts: r.lts || false, date: r.date, npm: r.npm }))
        .sort((a, b) => compare(b.version, a.version));
      if (!releases.length) throw Error('No Node.js packages for ' + target);
      this.cache = { at: Date.now(), releases };
      if (this.effective() === 'system' && !this.systemVersion) await this.status();
      this.onChange();
      return releases;
    })();
    try {
      return await this.checking;
    } finally {
      this.checking = null;
    }
  }

  async install(v, { force = false } = {}) {
    this.assertIdle(v);
    if (!force && this.versions().includes(v)) return;
    if (!platform || !arch) throw Error('Unsupported platform');
    this.pending = v;
    let tmp;
    try {
      this.last = 'Downloading Node.js ' + v;
      const base = `node-v${v}-${platform}-${arch}`;
      const filename = base + (win ? '.zip' : '.tar.gz');
      const url = origin + 'v' + v + '/';
      const expected = checksumFor(await this.fetch(url + 'SHASUMS256.txt'), [filename]);
      if (!expected) throw Error('Official SHA-256 missing for ' + filename);
      tmp = fs.mkdtempSync(path.join(this.root, '.install-'));
      const archive = path.join(tmp, filename);
      const actual = await this.get(url + filename, archive, (got, total) =>
        this.onProgress(v, total ? Math.round((90 * got) / total) : 0),
      );
      if (actual.toLowerCase() !== expected) throw Error('SHA-256 mismatch');
      this.last = 'Extracting verified archive…';
      this.onProgress(v, 92);
      const tar = win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
      await run(tar, ['-xf', archive, '-C', tmp], { timeout: 180000, windowsHide: true });
      const src = path.join(tmp, base),
        rt = files(src);
      if (!rt) throw Error('Node executable or npm CLI missing');
      const result = await run(rt.node, ['--version'], { timeout: 10000, windowsHide: true });
      if (result.stdout.trim() !== 'v' + v) throw Error('Unexpected Node binary version');
      // A project could have started while we were downloading.
      if (this.inUse(v)) throw Error(`Stop projects using Node.js ${v} first`);
      const old = this.effective();
      replaceDirectory(src, path.join(this.root, v));
      if (old !== this.effective()) this.remember(this.selected, old, this.effective());
      this.last = 'Installed Node.js ' + v;
      this.onProgress(v, 100);
    } catch (e) {
      this.last = e.message;
      throw e;
    } finally {
      this.pending = null;
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
      this.onChange();
    }
  }
}
module.exports = { NodeRuntimes, valid, DEFAULT_NODE };
