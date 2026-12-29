'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function findPython() {
  const names = process.platform === 'win32' ? ['python.exe'] : ['python3'];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(d => path.isAbsolute(d));
  const files = process.env.JSAMPP_PYTHON ? [process.env.JSAMPP_PYTHON]
    : dirs.flatMap(d => names.map(n => path.join(d, n)));
  return files.find(file => {
    try { return path.isAbsolute(file) && fs.statSync(file).isFile() && fs.statSync(file).size > 0; }
    catch { return false; }
  });
}

// Use the interpreter directly. No shell, debug reloader or directory listing.
const bootstrap = String.raw`
import os, sys, threading, runpy
from wsgiref.simple_server import make_server, WSGIRequestHandler
port = int(sys.argv[1])
def welcome(env, respond):
    body = ('<!doctype html><meta charset="utf-8"><title>JSAMPP · Python</title>'
            '<style>body{font:16px/1.7 system-ui;margin:12vh auto;max-width:38rem;padding:24px;color-scheme:light dark}code{color:#438afa}</style>'
            '<strong>JSAMPP · localhost:' + str(port) + '</strong><h1>Python ' + sys.version.split()[0] +
            ' พร้อมใช้งาน</h1><p>สร้าง <code>python/app.py</code> ในโฟลเดอร์เว็บ แล้วหยุดและเริ่ม Python อีกครั้ง</p>'
            '<pre>def application(env, respond):\n    respond("200 OK", [("Content-Type", "text/plain")])\n    return [b"Hello Python"]</pre>').encode()
    respond('200 OK', [('Content-Type','text/html; charset=utf-8')])
    return [body]
class Handler(WSGIRequestHandler):
    timeout = 15
    def parse_request(self):
        if not super().parse_request(): return False
        if self.headers.get('Host','').lower() not in ('localhost:'+str(port),'127.0.0.1:'+str(port)):
            self.send_error(403)
            return False
        return True
app = welcome
if sys.argv[2] == 'app':
    sys.path.insert(0, os.getcwd())
    values = runpy.run_path('app.py', run_name='jsampp_app')
    app = values.get('application', values.get('app'))
    if not callable(app): raise RuntimeError('python/app.py must define a WSGI application or app')
with make_server('127.0.0.1', port, app, handler_class=Handler) as server:
    def watch_panel():
        sys.stdin.buffer.read()
        os._exit(0)
    threading.Thread(target=watch_panel, daemon=True).start()
    print('JSAMPP_READY', flush=True)
    server.serve_forever()
`;

function pythonServer(root, port, log, onExit) {
  const exe = findPython();
  if (!exe) throw Error('Install Python 3 or set JSAMPP_PYTHON');
  const dir = path.join(root, 'python');
  const file = path.join(dir, 'app.py');
  const stat = p => fs.lstatSync(p, {throwIfNoEntry:false});
  if (stat(dir)?.isSymbolicLink() || stat(file)?.isSymbolicLink()) throw Error('Python project must be a local folder');
  const app = stat(file)?.isFile();
  let child, closed, stopping = false;
  return {
    start: () => new Promise((resolve, reject) => {
      child = spawn(exe, ['-I','-B','-u','-X','utf8','-c',bootstrap,String(port),app?'app':'welcome'], {
        cwd:app ? dir : root, windowsHide:true, stdio:['pipe','pipe','pipe'],
        env:{...process.env, PORT:String(port), HOST:'127.0.0.1'},
      });
      let ready = false, tail = '', buffer = '';
      const timer = setTimeout(() => reject(Error('Python startup timeout')), 15000);
      child.on('error', reject);
      child.stdin.on('error', () => {});
      child.stdout.setEncoding('utf8').on('data', data => {
        buffer += data;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop().slice(-4096);
        for (const line of lines) {
          if (!ready && line === 'JSAMPP_READY') { ready = true; clearTimeout(timer); resolve(); }
          else log('info', 'Python · ' + line.slice(0,2048));
        }
      });
      child.stderr.setEncoding('utf8').on('data', data => {
        tail = (tail + data).slice(-800);
        log(ready ? 'info' : 'error', 'Python · ' + data.trim().slice(0,2048));
      });
      closed = new Promise(done => child.once('close', code => {
        clearTimeout(timer);
        done();
        if (!ready) reject(Error(tail || 'Python failed to start (' + code + ')'));
        else if (!stopping) onExit('Python stopped (' + code + ')');
      }));
    }),
    async stop() {
      stopping = true;
      child?.stdin?.end();
      if (child?.pid && child.exitCode === null) child.kill();
      await closed;
    },
  };
}
module.exports = { findPython, pythonServer };
