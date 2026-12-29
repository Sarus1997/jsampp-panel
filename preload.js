const { contextBridge, ipcRenderer } = require('electron');
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  win: { minimize: call('win:minimize'), maximize: call('win:maximize'), close: call('win:close') },
  getState: call('state:get'),
  checkLanguage: call('language:check'),
  installLanguage: call('language:install'),
  services: { get: call('services:get'), set: call('services:set'), logs: call('services:logs') },
  storage: { scan: call('storage:scan'), clean: call('storage:clean') },
  startWeb: call('server:start'), stopWeb: call('server:stop'),
  startPython: call('python:start'), stopPython: call('python:stop'), openPython: call('python:open'),
  startPhp: call('php:start'), stopPhp: call('php:stop'), openPhp: call('php:open'),
  chooseFolder: call('root:choose'), openBrowser: call('open:browser'), openFolder: call('open:folder'),
  install: call('install:run'),
  startMaria: call('mariadb:start'), stopMaria: call('mariadb:stop'), copyMariaPassword: call('mariadb:copy'),
  openDbAdmin: call('open:dbadmin'),
  openPortal: call('portal:open'), setAdminPort: call('admin:port'),
  copyText: call('clip:write'),
  node: {
    status: call('node:status'), check: call('node:check'), manage: call('node:manage'),
    progress: cb => ipcRenderer.on('node:progress', (_e, data) => cb(data)),
  },
  comp: { list: call('comp:list'), check: call('comp:check'), install: call('comp:install'), restore: call('comp:restore'), remove: call('comp:remove'), setAuto: call('comp:auto'), openBackups: call('comp:backups') },
  ui: { save: call('ui:save'), get: call('ui:get') },
  release: { check: call('release:check'), open: call('release:open'), data: call('data:open'), chooseMaria: call('mariadb:choose-base') },
  securityCheck: call('security:check'),
  onLog: (cb) => ipcRenderer.on('log', (_e, x) => cb(x)),
  onStatus: (cb) => ipcRenderer.on('status', (_e, x) => cb(x)),
  onInstall: (cb) => ipcRenderer.on('install', (_e, x) => cb(x)),
});
