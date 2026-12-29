'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { download, fetchText } = require('./download');
const { setupPhp } = require('../scripts/setup-php');

const packages = {
  php: {
    version: '8.5.14', exe: 'php-cgi.exe', variable: 'JSAMPP_PHP_CGI',
    urls: ['', 'archives/'].map(sub => 'https://downloads.php.net/~windows/releases/' + sub + 'php-8.5.14-Win32-vs17-x64.zip'),
    digest: '4240f63b893efe5c1096a943ad15f2086423e6a72337d8087d33255b8fcc00c3',
  },
  python: {
    version: '3.14.6', exe: 'python.exe', variable: 'JSAMPP_PYTHON',
    urls: ['https://www.python.org/ftp/python/3.14.6/python-3.14.6-embed-amd64.zip'],
    digest: 'df901e84a896ff1ee720ad03377e0c8d8c2244fda79808aeeaff6316df1cb75c',
  },
};
const supported = process.platform === 'win32' && process.arch === 'x64';
const compare = (a,b) => a.localeCompare(b,'en',{numeric:true});
async function latestPackage(key, read = fetchText) {
  let version, urls, digest;
  if (key === 'php') {
    const base = 'https://downloads.php.net/~windows/releases/';
    const zip = JSON.parse(await read(base+'releases.json'))['8.5']?.['ts-vs17-x64']?.zip;
    version = /^php-(8\.5\.\d+)-Win32-vs17-x64\.zip$/.exec(zip?.path)?.[1];
    digest = zip?.sha256;
    urls = [base + zip?.path, base+'archives/'+zip?.path];
  } else if (key === 'python') {
    const base = 'https://www.python.org/';
    const page = await read(base+'downloads/windows/');
    const versions = [...page.matchAll(/href="https:\/\/www\.python\.org\/ftp\/python\/(3\.14\.\d+)\/python-\1-embed-amd64\.zip"/g)];
    version = versions.map(m=>m[1]).sort(compare).at(-1);
    if (!version) throw Error('Python x64 release missing');
    const html = await read(base+'downloads/release/python-'+version.replaceAll('.','')+'/');
    const url = base+'ftp/python/'+version+'/python-'+version+'-embed-amd64.zip';
    const row = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)?.find(r=>r.includes('href="'+url+'"'));
    digest = row?.match(/<code class="checksum">([\s\S]*?)<\/code>/)?.[1].replace(/<[^>]*>|\s/g,'');
    urls = [url];
  }
  if (!version || !/^[a-f0-9]{64}$/i.test(digest) || compare(version,packages[key].version)<0)
    throw Error('Invalid release metadata for '+key);
  return {...packages[key],version,urls,digest:digest.toLowerCase()};
}

function languageInstaller(base, get = download, read = fetchText) {
  const root = path.join(base, 'languages');
  const folder = (key,v) => path.join(root, key+'-'+v);
  const overrides = new Set(Object.keys(packages).filter(key => process.env[packages[key].variable]));
  const active = {}, candidates = {}, current = {}, pending = {}, checked = {};
  function activate(key,v) {
    current[key] = active[key] = v;
    process.env[packages[key].variable] = path.join(folder(key,v),packages[key].exe);
  }
  function status(key) {
    const version = (candidates[key] || packages[key]).version;
    return {version, supported, managed:!!active[key], override:overrides.has(key),
      current:current[key], checked:checked[key], checking:!!pending[key],
      update:!!(checked[key] && current[key] && compare(version,current[key])>0 && !overrides.has(key))};
  }
  if (supported && fs.existsSync(root)) {
    const dirs = fs.readdirSync(root,{withFileTypes:true});
    for (const key of Object.keys(packages)) {
      if (overrides.has(key)) continue;
      const series = key === 'php' ? /^php-(8\.5\.\d+)$/ : /^python-(3\.14\.\d+)$/;
      const v = dirs.filter(d=>d.isDirectory()).map(d=>series.exec(d.name)?.[1])
        .filter(v=>v && fs.statSync(path.join(folder(key,v),packages[key].exe),{throwIfNoEntry:false})?.isFile())
        .sort(compare).at(-1);
      if (v) activate(key,v);
    }
  }
  async function detect(key) {
    if (active[key]) return;
    const php = key === 'php';
    const file = php ? require('./php').findCgi() : require('./python').findPython();
    if (!file) return;
    const result = await exec(file,php ? ['-n','-v'] : ['-I','--version'],{windowsHide:true,timeout:8000});
    const v = /(?:PHP|Python) (\d+\.\d+\.\d+)/.exec(result.stdout+result.stderr)?.[1];
    if (!v) throw Error('Cannot identify '+key+' version');
    if (!active[key]) current[key] = v;
  }
  async function check(key,force=false) {
    if (!supported || !Object.hasOwn(packages,key)) throw Error('Unsupported runtime');
    if (pending[key]) return pending[key];
    if (!force && Date.now()-checked[key]<600000) return;
    pending[key] = (async()=>{
      await detect(key);
      const pkg = await latestPackage(key,read);
      candidates[key] = pkg;
      checked[key] = Date.now();
    })().finally(()=>delete pending[key]);
    return pending[key];
  }

  async function install(key, report = () => {}, signal, beforeActivate) {
    if (!Object.hasOwn(packages,key) || !supported || overrides.has(key)) throw Error('Runtime installation unavailable');
    await detect(key);
    const pkg = candidates[key] || packages[key];
    if (active[key] === pkg.version) return;
    if (current[key] && compare(current[key],pkg.version)>0) throw Error('Downgrade blocked');
    fs.mkdirSync(root,{recursive:true});
    const staging = fs.mkdtempSync(path.join(root,'.setup-'));
    try {
      const zip = path.join(staging,'package.zip');
      let digest;
      for (const url of pkg.urls) {
        try {
          digest = await get(url, zip, (n,total) => report(total ? Math.floor(85*n/total) : 0), signal);
          break;
        } catch (e) { if (signal?.aborted || url === pkg.urls.at(-1)) throw e; }
      }
      if (digest !== pkg.digest) throw Error(key + ' SHA-256 mismatch');
      report(87);
      const raw = path.join(staging,'raw');
      fs.mkdirSync(raw);
      const opts = {windowsHide:true, timeout:60000, cwd:staging, signal};
      await exec(path.join(process.env.SystemRoot,'System32','tar.exe'), ['-xf',zip,'-C',raw], opts);
      report(94);
      let ready = raw;
      if (key === 'php') {
        ready = path.join(staging,'php');
        setupPhp(raw, ready, null, true);
      } else {
        const {stdout} = await exec(path.join(raw,pkg.exe),
          ['-I','-B','-c','import sys, wsgiref.simple_server, ssl; print(sys.version.split()[0])'], opts);
        if (stdout.trim() !== pkg.version) throw Error('Incorrect Python version');
      }
      signal?.throwIfAborted();
      if (beforeActivate) await beforeActivate();
      signal?.throwIfAborted();
      // A recently exited CGI process or a Windows scanner can briefly hold DLLs.
      for (let attempt=0; ; attempt++) {
        signal?.throwIfAborted();
        try {
          await fs.promises.rename(ready,folder(key,pkg.version));
          break;
        } catch (e) {
          if (attempt >= 8 || !['EPERM','EBUSY','EACCES'].includes(e.code)) throw e;
          await new Promise(resolve=>setTimeout(resolve,100*(attempt+1)));
        }
      }
      activate(key,pkg.version);
      report(100);
    } finally {
      await fs.promises.rm(staging,{recursive:true,force:true,maxRetries:3}).catch(e=>console.warn(e.message));
    }
  }
  return {status, install, check};
}
module.exports = { languageInstaller, latestPackage };
