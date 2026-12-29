'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Put the actual Windows binaries next to the panel, without duplicating them in resources.
function windowsLayout(config, stage, nodeVersion, db) {
  const files = [
    ['php', 'php'],
    ['node-runtimes/' + nodeVersion, 'nodejs/' + nodeVersion],
    [path.basename(db.base), 'mariadb'],
  ];
  for (const file of ['php/php-cgi.exe', 'php/php.ini', 'node-runtimes/' + nodeVersion + '/node.exe',
    path.basename(db.base) + '/bin/mariadbd.exe', '../admin/index.html', '../admin/admin.js']) {
    if (!fs.statSync(path.join(stage, file)).isFile()) throw Error('Missing ' + file);
  }
  config.files = config.files.filter(f => f !== 'admin/**');
  config.extraResources = [];
  config.extraFiles = [
    { from: 'admin', to: 'admin', filter: ['**/*'] },
    ...files.map(([from, to]) => ({
      from: 'release-runtime/' + from, to,
      filter: to === 'mariadb'
        ? ['bin/**', 'lib/**', 'share/**', 'COPYING', 'CREDITS', 'README.md', 'THIRDPARTY', '!**/*.pdb', '!**/*.lib']
        : ['**/*'],
    })),
  ];
}
module.exports = { windowsLayout };
