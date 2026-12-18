'use strict';
// Electron 44 exposes install-electron instead of relying on its own npm lifecycle.
if(process.env.ELECTRON_SKIP_BINARY_DOWNLOAD==='1'){console.log('Skipping Electron binary (headless test job)');}else{const {spawnSync}=require('node:child_process');const path=require('node:path');const r=spawnSync(process.execPath,[path.join(path.dirname(require.resolve('electron/package.json')),'install.js')],{stdio:'inherit'});if(r.error||r.status!==0)throw r.error||Error('Electron binary installation failed');}
