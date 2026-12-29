'use strict';
// Native builds only: downloaded runtimes must match the architecture of the application.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { NodeRuntimes, valid, DEFAULT_NODE } = require('../lib/node-runtimes');
const { Installer, supported } = require('../lib/installer');
const { findMariadb } = require('../lib/runtime');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');
const stage = path.join(root, 'release-runtime');
const infoFile = path.join(root, 'release-info.json');
const configFile = path.join(root, 'release-config.json');
const platform = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
async function run() {
  const args = process.argv.slice(2);
  const target = args[0] === 'native' ? platform : args[0];
  if (target !== platform || !['x64', 'arm64'].includes(process.arch))
    throw Error('Build on the target OS and architecture');
  const core = args.includes('--core'),
    online = args.includes('--online'),
    portable = args.includes('--portable');
  const repo = process.env.JSAMPP_REPOSITORY || process.env.GITHUB_REPOSITORY || null;
  if (repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))
    throw Error('Invalid GitHub owner/repository');
  if (online && !repo) throw Error('Set JSAMPP_REPOSITORY=owner/repository for the online installer');
  if ((online || portable) && target !== 'win') throw Error('Windows installer target required');
  if (target === 'win' && process.arch !== 'x64' && !core)
    throw Error('Full Windows package currently requires x64 MariaDB');
  const original = fs.readFileSync(infoFile);
  try {
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    const nodeVersion = process.env.JSAMPP_NODE_VERSION || DEFAULT_NODE;
    if (!valid(nodeVersion)) throw Error('Set exact JSAMPP_NODE_VERSION');
    if (!core) {
      const runtimes = new NodeRuntimes(path.join(stage, 'node-runtimes'));
      console.log('Node.js ' + nodeVersion + ' · downloading and checking SHA-256');
      await runtimes.install(nodeVersion);
      console.log('Node.js ' + nodeVersion + ' · verified');
      if (supported().mariadb) {
        const inst = new Installer({ dir: stage, log: (_l, m) => console.log(m) });
        await inst.installAll();
        if (!findMariadb([stage])) throw Error('MariaDB package missing');
        fs.rmSync(path.join(stage, 'downloads'), { recursive: true, force: true });
      } else console.log('MariaDB not bundled on this platform; see installation guide.');
    }
    if (!core && target === "win") {
      const db = findMariadb([stage]);
      if (!db) throw Error("Windows full release requires MariaDB");
      await require("./bundle-php").bundlePhp(stage, db.base);
    }
    const localFolders = target === "win" && !core && !portable;
    const profile = core ? 'core' : supported().mariadb ? 'full' : 'node-bundled';
    fs.writeFileSync(
      infoFile,
      JSON.stringify(
        {
          repository: repo,
          channel: 'stable',
          profile, localFolders,
          nodeVersion: core ? null : nodeVersion,
          mariadb: findMariadb([stage])?.version || null,
        },
        null,
        2,
      ),
    );
    const config = structuredClone(pkg.build);
    if (localFolders) require("./windows-layout").windowsLayout(config, stage, nodeVersion, findMariadb([stage]));
    if (repo) {
      const [owner, name] = repo.split('/');
      config.publish = [{ provider: 'github', owner, repo: name }];
    } else config.publish = null;
    if (core) {
      config.nsis.artifactName = 'JSAMPP-Core-${version}-${arch}.${ext}';
      config.mac.artifactName = 'JSAMPP-Core-macOS-${version}-${arch}.${ext}';
      config.linux.artifactName = 'JSAMPP-Core-Linux-${version}-${arch}.${ext}';
    }
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    const targets =
      target === 'win'
        ? online
          ? ['nsis']
          : portable
            ? ['portable']
            : ['nsis']
        : target === 'mac'
          ? ['dmg']
          : ['AppImage'];
    const cli = require.resolve('electron-builder/out/cli/cli.js');
    const r = spawnSync(
      process.execPath,
      [cli, '--config', configFile, '--' + target, ...targets, '--' + process.arch, '--publish', 'never'],
      { cwd: root, stdio: 'inherit' },
    );
    if (r.error || r.status !== 0) throw r.error || Error('electron-builder exit ' + r.status);
    if (online)
      await require('./online-installer').buildOnline({
        repo,
        version: pkg.version,
        dist: path.join(root, config.directories.output),
      });
  } finally {
    fs.writeFileSync(infoFile, original);
    fs.rmSync(configFile, { force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
