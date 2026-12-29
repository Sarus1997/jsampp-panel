'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { download } = require('../lib/download');
const { setupPhp } = require('./setup-php');

// Pin the Windows PHP distribution and its digest together. Never package a developer's php.ini.
const name = 'php-8.5.14-Win32-vs17-x64.zip';
const digest = '4240f63b893efe5c1096a943ad15f2086423e6a72337d8087d33255b8fcc00c3';
async function bundlePhp(stage, dbBase) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jsampp-php-build-'));
  try {
    const local = process.env.JSAMPP_PHP_ZIP;
    const archive = local ? path.resolve(local) : path.join(tmp, name);
    let hash;
    if (local) {
      hash = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    } else {
      const base = 'https://downloads.php.net/~windows/releases/';
      hash = await download(base + name, archive).catch(() => download(base + 'archives/' + name, archive));
    }
    if (hash !== digest) throw Error('PHP SHA-256 mismatch: ' + name);
    const from = path.join(tmp, 'extracted');
    fs.mkdirSync(from);
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'),
      ['-xf', archive, '-C', from], { windowsHide: true });
    setupPhp(from, path.join(stage, 'php'), path.join(dbBase, 'bin'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}
module.exports = { bundlePhp };
