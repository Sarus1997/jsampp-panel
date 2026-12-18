'use strict';
// Optional download-only check. Runs on any host without executing Windows binaries.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mariadbPlan, mariadbChecksum, downloadMaria, VERSION_RE } = require('../lib/installer');
const { valid, DEFAULT_NODE } = require('../lib/node-runtimes');
const { fetchText, download } = require('../lib/download');
const { checksumFor } = require('../lib/verified-archive');

async function verifyWindows() {
  const node = process.env.JSAMPP_NODE_VERSION || DEFAULT_NODE;
  const db = process.env.JSAMPP_MARIADB_VERSION || process.env.JSADMIN_MARIADB_VERSION || '11.8.10';
  if (!valid(node) || !VERSION_RE.test(db)) throw Error('Specify exact versions');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsampp-check-'));
  const local = process.argv[2];
  async function verify(url, expected, transfer = (file) => download(url, file)) {
    if (!expected) throw Error('SHA-256 missing for ' + url);
    const name = path.posix.basename(url);
    console.log('Checking', name);
    let actual;
    if (local) {
      const hash = require('node:crypto').createHash('sha256');
      for await (const chunk of fs.createReadStream(path.resolve(local, name))) hash.update(chunk);
      actual = hash.digest('hex');
    } else actual = await transfer(path.join(dir, name));
    if (actual !== expected) throw Error('SHA-256 mismatch: ' + name);
    console.log('SHA-256 OK', name, actual);
  }
  try {
    const plan = mariadbPlan(db, 'win32', 'x64');
    const root = (process.env.JSADMIN_MARIADB_BASE || 'https://archive.mariadb.org').replace(/\/+$/, '');
    await verify(root + '/mariadb-' + db + '/' + plan.rel, await mariadbChecksum(db, plan), (file) =>
      downloadMaria(db, plan, file),
    );
    const base = 'https://nodejs.org/dist/v' + node + '/';
    const filename = 'node-v' + node + '-win-x64.zip';
    await verify(base + filename, checksumFor(await fetchText(base + 'SHASUMS256.txt'), [filename]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
verifyWindows().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
