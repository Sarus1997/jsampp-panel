'use strict';
const { spawn } = require('node:child_process');
const electron = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const markerDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'jsampp-smoke-marker-'));
const marker = path.join(markerDir, 'ok');
const child = spawn(
  electron,
  [
    path.join(__dirname, '..'),
    '--smoke-test',
    ...(process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
      ? ['--ozone-platform=headless', '--disable-gpu']
      : []),
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, JSAMPP_SMOKE_MARKER: marker },
  },
);
let text = '';
child.stdout.on('data', (c) => {
  process.stdout.write(c);
  text += c;
});
child.stderr.pipe(process.stderr);
const timeout = setTimeout(() => {
  child.kill();
  process.exitCode = 1;
}, 90000);
child.on('error', (e) => {
  console.error(e);
  clearTimeout(timeout);
  process.exitCode = 1;
});
child.on('close', (code) => {
  clearTimeout(timeout);
  const ok = fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === 'JSAMPP_ELECTRON_SMOKE_OK';
  fs.rmSync(markerDir, { recursive: true, force: true });
  if (code !== 0 || !ok) process.exitCode = 1;
});
