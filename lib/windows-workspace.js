'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { atomicJson } = require('./install-layout');

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
function plainDirectory(dir) {
  const info = stat(dir);
  if (info && (!info.isDirectory() || info.isSymbolicLink()))
    throw Error('Expected a local folder: ' + dir);
}

// Only Setup performs this transition. Never enumerate or delete a junction target.
function retireWorkspace(base) {
  const db = path.join(base, 'mariadb');
  const archive = path.join(base, 'previous-workspaces');
  plainDirectory(db);
  plainDirectory(archive);
  const entries = ['htdocs', 'config', 'plugins', 'logs', 'admin-auth.json', 'admin-history.jsonl',
    'mariadb/data', 'mariadb/backups', 'mariadb/my.ini', 'mariadb/jsampp-state.json',
    'mariadb/restore-in-progress.json'];
  let saved;
  for (const entry of entries) {
    const file = path.join(base, entry);
    const info = stat(file);
    if (!info) continue;
    if (info.isSymbolicLink()) {
      fs.unlinkSync(file);
      continue;
    }
    if (!saved) {
      fs.mkdirSync(archive, { recursive: true });
      saved = fs.mkdtempSync(path.join(archive, 'saved-'));
    }
    const dest = path.join(saved, entry);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(file, dest);
  }
}

function installation(base, initMode) {
  const marker = path.join(base, '.jsampp-install.json');
  const info = stat(marker);
  if (info) {
    if (!info.isFile()) throw Error('Invalid installation marker');
    const current = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (!/^[a-f0-9]{32}$/.test(current.id) || !['local', 'shared'].includes(current.mode))
      throw Error('Invalid JSAMPP installation profile');
    if (!initMode || current.mode === initMode) return current;
  }
  if (!initMode) throw Error('Run JSAMPP Setup to initialize this installation.');
  if (initMode === 'local') retireWorkspace(base);
  const current = { id: randomUUID().replaceAll('-', ''), mode: initMode };
  atomicJson(marker, current);
  return current;
}

function setupWindowsWorkspace(base, settings, profile) {
  for (const name of ['config', 'plugins', 'logs']) {
    const dir = path.join(base, name);
    plainDirectory(dir);
    fs.mkdirSync(dir, { recursive: true });
  }
  atomicJson(path.join(base, 'config', 'paths.json'), {
    web: settings.root, database: path.join(base, 'mariadb', 'data'),
    backups: path.join(base, 'mariadb', 'backups'), settings: path.join(profile, 'settings.json'),
  });
}
module.exports = { setupWindowsWorkspace, installation };
