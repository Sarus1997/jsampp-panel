'use strict';
// Import the binaries of an extracted Windows PHP distribution, never its php.ini or site data.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { rootCertificates } = require('node:tls');
function setupPhp(from, dest, crt, portable = false) {
  const extensions = ['bz2', 'curl', 'mbstring', 'exif', 'fileinfo', 'gettext', 'ftp', 'openssl',
    'mysqli', 'pdo_mysql', 'pdo_sqlite', 'sqlite3', 'gd', 'intl', 'zip', 'sodium'];
  const files = [
    'php.exe', 'php-cgi.exe', 'license.txt', 'readme-redist-bins.txt',
    ...fs.readdirSync(from).filter(n => /\.dll$/i.test(n) && !/apache|phpdbg/i.test(n)),
    ...extensions.map(n => 'ext/php_' + n + '.dll'),
  ];
  for (const file of files) {
    if (!fs.statSync(path.join(from, file)).isFile()) throw Error('Missing ' + file);
  }
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  fs.mkdirSync(dest); // Never overwrite an existing installation.
  fs.mkdirSync(path.join(dest, 'ext'));
  for (const file of files) fs.copyFileSync(path.join(from, file), path.join(dest, file), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(dest, 'ca.pem'), rootCertificates.join('\n') + '\n');
  if (crt) {
    for (const name of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'])
      fs.copyFileSync(path.join(crt, name), path.join(dest, name), fs.constants.COPYFILE_EXCL);
  }
  const base = crt || portable ? '${JSAMPP_PHP_DIR}' : dest.replaceAll('\\', '/');
  const ini = path.join(dest, 'php.ini');
  fs.writeFileSync(ini, [
    '[PHP]', 'expose_php=Off', 'display_errors=Off', 'log_errors=On',
    'error_reporting=E_ALL', 'memory_limit=256M', 'max_execution_time=30',
    'post_max_size=16M', 'upload_max_filesize=16M', 'session.use_strict_mode=1',
    'session.cookie_httponly=1', 'session.cookie_samesite=Lax',
    'date.timezone=' + Intl.DateTimeFormat().resolvedOptions().timeZone,
    'extension_dir="' + base + '/ext"', 'curl.cainfo="' + base + '/ca.pem"',
    'openssl.cafile="' + base + '/ca.pem"', ...extensions.map(e => 'extension=' + e), '',
  ].join('\r\n'));
  const options = {
    cwd: dest, windowsHide:true, encoding:'utf8', timeout:10000,
    env: { JSAMPP_PHP_DIR:dest.replaceAll('\\', '/'), SystemRoot:process.env.SystemRoot, PATH:dest + ';' + process.env.SystemRoot + '\\System32' },
  };
  const modules = execFileSync(path.join(dest, 'php.exe'), ['-c', ini, '-m'], options).toLowerCase().split(/\r?\n/);
  for (const e of extensions) if (!modules.includes(e)) throw Error('Could not load ' + e);
  console.log(execFileSync(path.join(dest, 'php-cgi.exe'), ['-c', ini, '-v'], options).split('\n')[0]);
  console.log('PHP ready at ' + dest);
}

if (require.main === module) {
  if (process.platform !== "win32" || !process.argv[2])
    throw Error("Usage on Windows: node scripts/setup-php.js <extracted PHP folder>");
  setupPhp(path.resolve(process.argv[2]), path.resolve(__dirname, "../runtime/php"));
}
module.exports = { setupPhp };
