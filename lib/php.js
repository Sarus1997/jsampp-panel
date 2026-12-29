'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { validateHeaderName, validateHeaderValue } = require('node:http');

function findCgi() {
  const win = process.platform === 'win32';
  const name = win ? 'php-cgi.exe' : 'php-cgi';
  const dirs = [path.resolve(__dirname, '../runtime/php')];
  if (win && process.resourcesPath && require("../release-info.json").localFolders)
    dirs.unshift(path.resolve(process.resourcesPath, "../php"));
  if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, 'runtime', 'php'));
  if (!win) dirs.push(...(process.env.PATH || '').split(path.delimiter).filter(d => path.isAbsolute(d)));
  const candidates = process.env.JSAMPP_PHP_CGI ? [process.env.JSAMPP_PHP_CGI] : dirs.map(d => path.join(d, name));
  return candidates.find(f => path.isAbsolute(f) && fs.statSync(f, { throwIfNoEntry: false })?.isFile());
}

// Windows CGI can lose Unicode characters when it reads command-line and environment paths.
let cachedDir, cachedAlias;
function phpDirectory(exe) {
  const dir = path.dirname(exe);
  if (process.platform !== "win32" || /^[\x00-\x7f]+$/.test(dir)) return dir;
  if (cachedDir === dir) return cachedAlias;
  cachedDir = dir;
  cachedAlias = dir;
  try {
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const alias = require("node:child_process").execFileSync(shell, [
      "-NoProfile", "-NonInteractive", "-Command",
      "(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:JSAMPP_DIR).ShortPath",
    ], { windowsHide: true, timeout: 5000, encoding: "utf8", env: { ...process.env, JSAMPP_DIR: dir } }).trim();
    if (path.isAbsolute(alias) && fs.realpathSync.native(alias) === fs.realpathSync.native(dir))
      cachedAlias = alias;
  } catch { /* Windows may have disabled short names. */ }
  return cachedAlias;
}

async function servePhp(req, res, file, root, url, log, publicPort, databasePort) {
  const exe = findCgi();
  if (!exe) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('PHP CGI unavailable. Set JSAMPP_PHP_CGI to the full php-cgi path and restart JSAMPP.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) {
      res.writeHead(413);
      return res.end();
    }
    chunks.push(chunk);
  }
  if (res.destroyed) return;
  const env = {
    GATEWAY_INTERFACE: 'CGI/1.1', REDIRECT_STATUS: '200', SERVER_SOFTWARE: 'JSAMPP',
    SERVER_PROTOCOL: 'HTTP/' + req.httpVersion, SERVER_NAME: url.hostname,
    SERVER_PORT: String(publicPort || req.socket.localPort), SERVER_ADDR: req.socket.localAddress,
    REMOTE_ADDR: req.socket.remoteAddress, REMOTE_PORT: String(req.socket.remotePort),
    DOCUMENT_ROOT: root, SCRIPT_FILENAME: file,
    SCRIPT_NAME: '/' + path.relative(root, file).split(path.sep).join('/'),
    REQUEST_METHOD: req.method, REQUEST_URI: req.url, QUERY_STRING: url.search.slice(1),
    CONTENT_TYPE: req.headers['content-type'] || '', CONTENT_LENGTH: String(size),
  };
  if (req.socket.encrypted) env.HTTPS = 'on';
  // Fetch the current port per request. Database credentials stay with the application.
  if (Number.isInteger(databasePort) && databasePort > 0 && databasePort <= 65535) {
    env.JSAMPP_DB_HOST = '127.0.0.1';
    env.JSAMPP_DB_PORT = String(databasePort);
  }
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'HOME', 'USERPROFILE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const phpDir = phpDirectory(exe);
  // cwd already points to the checked script directory, even if its name is not ASCII.
  if (process.platform === "win32" && /[^\x00-\x7f]/.test(path.dirname(file)))
    env.SCRIPT_FILENAME = "./" + path.basename(file);
  env.JSAMPP_PHP_DIR = phpDir.replaceAll('\\', '/');
  env.PATH = [phpDir, ...(process.env.PATH || '').split(path.delimiter)
    .filter(dir => path.isAbsolute(dir) && !/(^|[\\/])xampp([\\/]|$)/i.test(dir))].join(path.delimiter);
  const ini = path.join(phpDir, 'php.ini');
  const config = fs.existsSync(ini) ? ['-c', ini] : [];
  // CGI may ignore -c when QUERY_STRING is present, including an empty string.
  if (config.length) env.PHPRC = ini;
  for (const [name, value] of Object.entries(req.headers)) {
    if (/^[a-z0-9-]+$/.test(name) && !/^(proxy|content-type|content-length|transfer-encoding|connection)$/.test(name))
      env['HTTP_' + name.toUpperCase().replaceAll('-', '_')] = value;
  }
  // Never pass the query string as command line arguments.
  const child = execFile(exe, [...config, '-d', 'display_errors=0', '-d', 'log_errors=1'], {
    cwd: path.dirname(file), env, windowsHide: true, encoding: 'buffer',
    timeout: 30000, maxBuffer: 32 * 1024 * 1024,
  }, (error, output, stderr) => {
    if (res.destroyed) return;
    if (stderr.length) log('warn', stderr.toString().slice(0, 2048));
    try {
      const split = output.indexOf('\r\n\r\n');
      if (error || split < 0 || split > 65536) throw Error(error?.code || 'Invalid CGI response');
      let status = 200;
      const headers = [];
      for (const line of output.toString('latin1', 0, split).split('\r\n')) {
        const i = line.indexOf(':');
        if (i < 1) throw Error('Invalid CGI header');
        const name = line.slice(0, i), value = line.slice(i + 1).trim();
        if (/^status$/i.test(name)) {
          status = Number(value.split(' ')[0]);
          if (!Number.isInteger(status) || status < 200 || status > 599) throw Error('Invalid CGI status');
        } else if (!/^(connection|transfer-encoding|content-length|keep-alive|upgrade|trailer|x-content-type-options)$/i.test(name)) {
          validateHeaderName(name);
          validateHeaderValue(name, value);
          headers.push([name, value]);
        }
      }
      res.statusCode = status;
      for (const [name, value] of headers) res.appendHeader(name, value);
      res.end(output.subarray(split + 4));
    } catch (e) {
      log('error', 'PHP CGI: ' + e.message);
      res.statusCode = error?.killed ? 504 : 502;
      res.end('PHP request failed. Check JSAMPP logs.');
    }
  });
  res.once('close', () => { if (child.exitCode === null) child.kill(); });
  child.stdin.on('error', () => {}); // CGI may exit before reading the body.
  child.stdin.end(Buffer.concat(chunks));
}

module.exports = { servePhp, findCgi, phpDirectory };
