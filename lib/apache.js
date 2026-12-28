'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

function findApache() {
  if (process.platform !== 'win32') return null;
  const exe = process.env.JSAMPP_HTTPD || 'C:\\xampp\\apache\\bin\\httpd.exe';
  return path.isAbsolute(exe) && fs.statSync(exe, {throwIfNoEntry:false})?.isFile() ? exe : null;
}

// Run an isolated, single-process Apache frontend. PHP project filtering,
// CGI execution and the DB Studio redirect stay in the PHP-only listener.
function apacheProxy(backend, port, onExit) {
  let child, dir, stopping = false, ready = false, failure = '';
  async function stop() {
    if (stopping) return;
    stopping = true;
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const done = once(child, 'close').catch(() => {});
      child.kill();
      await done;
    }
    await backend.stop();
    if (dir) await fs.promises.rm(dir, {recursive:true, force:true, maxRetries:3}).catch(() => {});
  }
  async function start() {
    const exe = findApache();
    if (!exe) throw Error('Apache not found. Set JSAMPP_HTTPD to httpd.exe.');
    const home = path.dirname(path.dirname(exe));
    await backend.start();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsampp-httpd-'));
    const config = path.join(dir, 'httpd.conf');
    const url = 'http://127.0.0.1:' + backend.boundPort + '/';
    const stamp = require('node:crypto').randomUUID();
    const tmp = dir.replaceAll('\\','/');
    if (/["\r\n$]/.test(tmp)) throw Error('Unsupported Apache temporary path');
    fs.writeFileSync(config, [
      'ServerName localhost', 'Listen 127.0.0.1:' + port,
      'PidFile "' + tmp + '/httpd.pid"', 'ErrorLog "' + tmp + '/error.log"',
      'DocumentRoot "' + tmp + '"',
      'LoadModule authz_core_module modules/mod_authz_core.so',
      'LoadModule proxy_module modules/mod_proxy.so',
      'LoadModule proxy_http_module modules/mod_proxy_http.so',
      'LoadModule headers_module modules/mod_headers.so',
      '<Directory />','Require all denied','AllowOverride None','</Directory>',
      'ProxyRequests Off','ProxyPreserveHost On','ProxyAddHeaders Off',
      'ProxyPass / ' + url + ' retry=0 timeout=60',
      'Header always set X-JSAMPP-Apache "' + stamp + '"',
    ].join('\n') + '\n');
    child = spawn(exe, ['-X','-d',home,'-f',config], {
      cwd:home, windowsHide:true, stdio:['ignore','ignore','pipe'],
    });
    child.stderr.on('data', chunk => { failure = (failure + chunk).slice(-800); });
    child.on('error', e => { failure = e.message; });
    child.once('close', async () => {
      if (ready && !stopping) {
        await stop();
        onExit('Apache stopped unexpectedly');
      }
    });
    for (let i=0; i<50; i++) {
      await delay(100);
      if (!child.pid || child.exitCode !== null || child.signalCode) break;
      try {
        const res = await fetch('http://127.0.0.1:' + port + '/jsadmin/', {
          redirect:'manual', signal:AbortSignal.timeout(400),
        });
        await res.body?.cancel();
        if (res.status === 302 && res.headers.get('x-jsampp-apache') === stamp) {
          ready = true;
          return;
        }
      } catch { /* waiting for the listener */ }
    }
    const log = path.join(dir,'error.log');
    throw Error('Apache startup failed: ' + (failure || (fs.existsSync(log) && fs.readFileSync(log,'utf8').slice(-500)) || port));
  }
  return { start, stop };
}
module.exports = { findApache, apacheProxy };
