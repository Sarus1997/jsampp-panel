// แกนของเซิร์ฟเวอร์: รันไฟล์ .js .jhtml .mjs .ts .tsx .jsx ใหม่ทุกครั้งที่ถูกเรียก (เหมือน PHP)
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { pathToFileURL } = require('url');
const { inside, safePath } = require('./lib/projects');

// ไฟล์กลุ่มที่ต้องแปลงด้วย esbuild ก่อนรัน -> loader ที่ใช้
const MODERN = { '.ts': 'ts', '.mts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx', '.mjs': 'js' };
const EXEC_EXT = ['.js', '.jhtml', ...Object.keys(MODERN)];
const INDEXES = ['index.js', 'index.ts', 'index.tsx', 'index.jsx', 'index.mjs', 'index.jhtml', 'index.html'];
const RESOLVE_EXT = ['.ts', '.tsx', '.jsx', '.mjs', '.mts', '.js', '.json'];
const MIME = require('./lib/mime');
const { servePhp } = require('./lib/php');
const phpSource = file => /\.(?:php\d*|phtml|phps|phar|inc)(?:[. :~]|$)/i.test(path.basename(file));
// ถ้าเบราว์เซอร์ขอไฟล์ในฐานะ <script>/Worker ให้ส่งซอร์สไปตรงๆ ไม่รันบนเซิร์ฟเวอร์
const ASSET_DEST = new Set(['script', 'worker', 'sharedworker', 'serviceworker', 'audioworklet', 'paintworklet']);

/* ---------- JSX -> HTML (ตัวเรนเดอร์เล็กๆ ในตัว ไม่ต้องใช้ React) ---------- */
class Raw { constructor(s) { this.s = s; } }
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ATTR = { className: 'class', htmlFor: 'for', charSet: 'charset', httpEquiv: 'http-equiv', tabIndex: 'tabindex' };
const UNITLESS = new Set(['lineHeight', 'flex', 'flexGrow', 'flexShrink', 'opacity', 'zIndex', 'fontWeight', 'order']);

// เรนเดอร์ "ลูกของ JSX": ข้อความจะถูก escape เสมอ
function render(node) {
  if (node == null || node === false || node === true) return '';
  if (node instanceof Raw) return node.s;
  if (Array.isArray(node)) return node.map(render).join('');
  return escapeHtml(node);
}
// แปลงค่าที่ echo / return ออกหน้าเว็บ: สตริงธรรมดาออกตามจริง (ไม่ escape) เหมือน echo ของ PHP
function toOut(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(toOut).join('');
  return String(v);
}
function styleString(o) {
  return Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => {
    const prop = k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    return `${prop}:${typeof v === 'number' && v !== 0 && !UNITLESS.has(k) ? v + 'px' : v}`;
  }).join(';');
}
function Fragment({ children }) { return children; }
function h(tag, props, ...kids) {
  props = props || {};
  const children = kids.length > 1 ? kids : kids[0];
  if (typeof tag === 'function') return new Raw(render(tag({ ...props, children })));
  let attrs = '';
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || k === 'key' || k === 'dangerouslySetInnerHTML' || v == null || v === false || typeof v === 'function') continue;
    const name = ATTR[k] || k;
    if (v === true) attrs += ` ${name}`;
    else attrs += ` ${name}="${escapeHtml(k === 'style' && typeof v === 'object' ? styleString(v) : v)}"`;
  }
  if (VOID.has(tag)) return new Raw(`<${tag}${attrs}>`);
  const inner = props.dangerouslySetInnerHTML ? props.dangerouslySetInnerHTML.__html : render(children);
  return new Raw(`<${tag}${attrs}>${inner}</${tag}>`);
}

/* ---------- แปลง TS/JSX/ESM ด้วย esbuild (cache ตามเวลาแก้ไฟล์) ---------- */
let esbuild = null;
const transformCache = new Map();
function transform(file) {
  const st = fs.statSync(file);
  const hit = transformCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.code;
  if (!esbuild) {
    try { esbuild = require('esbuild'); }
    catch { throw new Error('ยังไม่ได้ติดตั้ง esbuild สำหรับไฟล์ .ts/.tsx/.jsx/.mjs — รัน npm install ในโฟลเดอร์โปรแกรม'); }
  }
  const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), {
    loader: MODERN[path.extname(file).toLowerCase()],
    format: 'cjs', target: 'node20',
    jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment',
    sourcefile: file,
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(file).href) },
  });
  if (transformCache.size >= 200) transformCache.delete(transformCache.keys().next().value); // จำกัด cache
  transformCache.set(file, { mtime: st.mtimeMs, size: st.size, code });
  return code;
}

// หาไฟล์จากพาธแบบไม่มีนามสกุล / โฟลเดอร์ / `./x.js` ที่จริงคือ x.ts
function resolveFile(base) {
  const isFile = (p) => fs.existsSync(p) && fs.statSync(p).isFile();
  if (isFile(base)) return base;
  for (const e of RESOLVE_EXT) if (isFile(base + e)) return base + e;
  if (/\.js$/.test(base)) for (const e of ['.ts', '.tsx']) if (isFile(base.slice(0, -3) + e)) return base.slice(0, -3) + e;
  for (const e of RESOLVE_EXT) if (isFile(path.join(base, 'index' + e))) return path.join(base, 'index' + e);
  return null;
}

// HTML ผสม <?js ... ?>  ->  โค้ด JS ที่เรียก echo()
function compileTemplate(src) {
  let code = '', last = 0, m;
  const re = /<\?js([\s\S]*?)\?>/g;
  while ((m = re.exec(src))) {
    code += `echo(${JSON.stringify(src.slice(last, m.index))});\n${m[1]}\n`;
    last = re.lastIndex;
  }
  return code + `echo(${JSON.stringify(src.slice(last))});`;
}

const MAX_BODY = 10 * 1024 * 1024; // กันคำขอขนาดใหญ่กิน RAM
// รับเฉพาะชื่อเครื่องตัวเอง (กัน DNS rebinding: เว็บภายนอกชี้โดเมนมาที่ 127.0.0.1 เพื่อเรียกสคริปต์ในเครื่อง)
const localHost = (host = '') => /^((.+\.)?localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); else chunks.length = 0; });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(Object.assign(new Error('ข้อมูลที่ส่งมาใหญ่เกิน 10 MB'), { status: 413 }));
      const raw = Buffer.concat(chunks).toString();
      const type = req.headers['content-type'] || '';
      try {
        if (type.includes('json')) return resolve(JSON.parse(raw));
        if (type.includes('urlencoded')) return resolve(Object.fromEntries(new URLSearchParams(raw)));
      } catch { }
      resolve({});
    });
  });
}

// ส่งต่อคำขอไปยังเซิร์ฟเวอร์อื่น (เช่น next start / node server.js / vite dev)
function upstreamPath(reqUrl, prefix, target) {
  let p = reqUrl;
  if (prefix && (p === prefix || p.startsWith(prefix + '/') || p.startsWith(prefix + '?'))) p = p.slice(prefix.length);
  if (!p.startsWith('/')) p = '/' + p;
  return target.pathname.replace(/\/$/, '') + p;
}
function proxyRequest(req, res, targetUrl, prefix) {
  const t = new URL(targetUrl);
  const lib = t.protocol === 'https:' ? https : http;
  const preq = lib.request({
    hostname: t.hostname, port: t.port || (t.protocol === 'https:' ? 443 : 80), method: req.method,
    path: upstreamPath(req.url, prefix, t),
    headers: { ...req.headers, cookie: (req.headers.cookie || '').split(';').filter(x => !/^\s*jsadmin_sid=/.test(x)).join(';'), host: t.host, 'x-forwarded-host': req.headers.host || '', 'x-forwarded-proto': req.socket.encrypted ? 'https' : 'http' }, timeout: 120000,
  }, (pres) => { res.writeHead(pres.statusCode, pres.headers); pres.pipe(res); });
  preq.on('timeout', () => preq.destroy(new Error('Upstream timeout')));
  req.on('aborted', () => preq.destroy());
  preq.on('error', (err) => {
    if (!res.headersSent) { res.statusCode = 502; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); }
    res.end(`502 เชื่อมต่อ ${t.host} ไม่ได้ — เปิดเซิร์ฟเวอร์นั้นแล้วหรือยัง (เช่น npm start)?\n${err.message}`);
  });
  req.pipe(preq);
}

function createJsServer({ root, port, log = () => { }, mariadb = null, adminUrl = null, projects = null, tlsOptions = null, phpOnly = false, nodeOnly = false, listenPort = port }) {
  root = fs.realpathSync(root);
  const blocked = rel => rel.split(/[\\/]/).some(seg => (seg.startsWith('.') && seg !== '.well-known') || /^(node_modules|package(?:-lock)?\.json|npm-shrinkwrap\.json|jsadmin\.json|jsampp-project\.json(?:\..*)?|.*\.(?:pem|key|sqlite|sql|log|py|pyc|pyw))$/i.test(seg));
  const checked = file => { try { return safePath(root, path.relative(root, file)); } catch { return null; } };
  const phpRequest = (req, res, file, url) =>
    servePhp(req, res, file, root, url, log, port, mariadb?.info?.().port);

  async function runScript(file, req, res, url) {
    const ext = path.extname(file).toLowerCase();
    let out = '';
    const scriptLog = (level) => (...a) => log(level, `[${path.basename(file)}] ${a.join(' ')}`);
    const echo = (...a) => { out += a.map(toOut).join(''); };
    const header = (k, v) => res.setHeader(k, v);
    const status = (c) => { res.statusCode = c; };
    const $_GET = Object.fromEntries(url.searchParams);
    const $_POST = req.method === 'POST' ? await readBody(req) : {};
    const $_SERVER = { method: req.method, url: req.url, headers: req.headers };
    // ใช้งาน: await mariadb.query('SELECT ...', [params])  /  mariadb.use('ชื่อฐานข้อมูล').query(...)
    const ctx = { $_GET, $_POST, $_SERVER, echo, header, status, req, res, mariadb: mariadb || undefined };

    const sandbox = {
      ...ctx, h, Fragment, process, Buffer, setTimeout, URL, URLSearchParams,
      console: { log: scriptLog('info'), info: scriptLog('info'), warn: scriptLog('warn'), error: scriptLog('error') },
      __filename: file, __dirname: path.dirname(file),
    };
    vm.createContext(sandbox);

    // ระบบโมดูลของเราเอง: import/require ไฟล์ .ts/.tsx/.jsx/.mjs ได้, โหลดใหม่ทุกคำขอ
    const cache = new Map();
    const makeRequire = (from) => (spec) => {
      if (spec.startsWith('.') || path.isAbsolute(spec)) {
        const found = resolveFile(path.resolve(path.dirname(from), spec));
        if (!found) { const e = new Error(`ไม่พบโมดูล '${spec}' (จาก ${from})`); e.code = 'MODULE_NOT_FOUND'; throw e; }
        return load(found);
      }
      return createRequire(from)(spec); // โมดูลของ Node และ node_modules
    };
    function load(f) {
      if (cache.has(f)) return cache.get(f).exports;
      const e = path.extname(f).toLowerCase();
      const mod = { exports: {} };
      cache.set(f, mod);
      if (e === '.json') { mod.exports = JSON.parse(fs.readFileSync(f, 'utf8')); return mod.exports; }
      const code = MODERN[e] ? transform(f) : fs.readFileSync(f, 'utf8');
      const fn = vm.runInContext(`(function (exports, require, module, __filename, __dirname) {${code}\n})`, sandbox, { filename: f });
      fn.call(mod.exports, mod.exports, makeRequire(f), mod, f, path.dirname(f));
      return mod.exports;
    }
    sandbox.require = makeRequire(file);

    if (MODERN[ext]) {
      // ไฟล์สมัยใหม่: รันโค้ดบนสุด แล้วถ้ามี export default จะเรียก/แสดงผลให้
      const mod = load(file);
      let def = mod && typeof mod === 'object' && 'default' in mod ? mod.default : (typeof mod === 'function' ? mod : undefined);
      if (typeof def === 'function') def = await def(ctx);
      if (def instanceof Raw || Array.isArray(def) || ['string', 'number'].includes(typeof def)) out += toOut(def);
      if (/^\s*<html/i.test(out)) out = '<!DOCTYPE html>' + out;
    } else {
      // .js / .jhtml: เหมือนเดิม ใช้ await ระดับบนสุดได้
      let code = fs.readFileSync(file, 'utf8');
      if (ext === '.jhtml') code = compileTemplate(code);
      await vm.runInContext(`(async () => {\n${code}\n})()`, sandbox, { filename: file });
    }
    return out;
  }

  // หา jsadmin.json ที่ใกล้ที่สุดขึ้นไปจากโฟลเดอร์ของไฟล์ที่ขอ
  function findConfig(target) {
    const segs = path.relative(root, target).split(path.sep).filter((x) => x && x !== '..');
    for (let i = segs.length; i >= 0; i--) {
      const dir = path.join(root, ...segs.slice(0, i));
      const f = path.join(dir, 'jsadmin.json');
      if (!checked(f)) continue;
      try { return { cfg: JSON.parse(fs.readFileSync(f, 'utf8')), dir, prefix: i ? '/' + segs.slice(0, i).join('/') : '' }; }
      catch (e) { log('warn', `อ่าน ${f} ไม่ได้: ${e.message}`); }
    }
    return { cfg: {}, dir: root, prefix: '' };
  }

  function welcome(res, runtime, details) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="th"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>JSAMPP · ${runtime}</title><style>
      body{margin:0;padding:0 16px;background:linear-gradient(120deg,#d6e8ff,#eee7fb,#fae6ee) fixed;color:#1c1c20;font:16px/1.8 -apple-system,"Segoe UI",system-ui,sans-serif}
      main{max-width:36rem;margin:12vh auto;padding:clamp(22px,6vw,44px);background:#ffffffbf;border:1px solid #ffffffd0;border-radius:22px;box-shadow:0 12px 44px #172a5512}
      header{color:#3359be;font-weight:700}small{float:right;color:#067659}h1{margin:24px 0 10px;line-height:1.25}
      a{color:#3359be}code{background:#eef1f6;color:#152746;padding:3px 6px;border-radius:5px;overflow-wrap:anywhere}
      @media(prefers-color-scheme:dark){body{background:linear-gradient(120deg,#142640,#282338,#321e2c) fixed;color:#edf3fa}main{background:#303035d9;border-color:#ffffff12}header,a{color:#9ebcff}small{color:#61deb5}}
      </style><main><header>JSAMPP <small>● localhost:${Number(port)}</small></header>
      <h1>${runtime} พร้อมใช้งาน</h1>${details}</main></html>`);
  }

  function plainIndex(folder) {
    const dir = path.join(root, folder);
    if (fs.existsSync(path.join(dir,'jsadmin.json')) || fs.existsSync(path.join(root,'jsadmin.json'))) return null;
    const index = path.join(dir,'index.php');
    return fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory() && fs.lstatSync(index,{throwIfNoEntry:false})?.isFile() && checked(index);
  }

  function phpHome(res) {
    const sites = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || blocked(entry.name)) continue;
      const file = checked(path.join(root, entry.name, 'jsadmin.json'));
      try {
        const cfg = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : plainIndex(entry.name) ? {mode:'php'} : {};
        if (cfg.mode === 'php' && !cfg.proxy)
          sites.push('<li><a href="/' + encodeURIComponent(entry.name) + '/">' + escapeHtml(entry.name) + '</a></li>');
      } catch { /* Ignore unreadable or incomplete project configs. */ }
    }
    welcome(res, 'PHP', '<ul>' + sites.join('') + '</ul>' +
      '<p>วาง <code>index.php</code> ในโฟลเดอร์เว็บเพื่อใช้เป็นหน้าแรก</p>' +
      '<p>สำหรับเว็บในโฟลเดอร์ย่อย ให้เพิ่ม <code>jsadmin.json</code> ที่มี <code>{"mode":"php"}</code> ไว้ข้าง <code>index.php</code></p>');
  }

  const scheme = tlsOptions ? 'https' : 'http';
  const handler = async (req, res) => {
    const t0 = Date.now();
    let pathname = req.url;
    res.on('finish', () => {
      if (pathname.startsWith('/jsadmin') && res.statusCode < 400) return; // ไม่รก log ด้วยคำขอของ DB Admin
      log(res.statusCode >= 500 ? 'error' : 'info', `${req.method} ${pathname}  ${res.statusCode}  ${Date.now() - t0}ms`);
    });
    try {
      const url = new URL(req.url, `${scheme}://${req.headers.host || 'localhost'}`);
      pathname = url.pathname;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (!localHost(req.headers.host)) { res.statusCode = 403; return res.end('403 Forbidden: use http://localhost'); }
      if (url.pathname === '/jsadmin' || url.pathname.startsWith('/jsadmin/')) {
        if (!adminUrl) { res.statusCode = 404; return res.end('DB Studio unavailable'); }
        res.writeHead(302, { Location: adminUrl }); return res.end();
      }
      if (url.pathname === '/__portal' || url.pathname.startsWith('/__portal/')) {
        res.statusCode = 403; return res.end('Open the authorized Project Portal from JSAMPP Panel.');
      }
      if (/%2f|%5c/i.test(url.pathname)) { res.statusCode = 400; return res.end('Invalid path'); }
      if (url.hostname === '127.0.0.1' || url.hostname === '[::1]') { res.writeHead(307, { Location: `${scheme}://localhost:${port}${url.pathname}${url.search}` }); return res.end(); }
      let rel;
      try { rel = decodeURIComponent(url.pathname); }
      catch { res.statusCode = 400; return res.end('Invalid path'); }
      if (blocked(rel) || rel.includes('\\') || rel.includes('\0')) { res.statusCode = 404; return res.end('Not found'); }
      const managed = !phpOnly && projects?.route(url.hostname, pathname, scheme, port);
      if (managed) {
        if (managed.redirect) { res.writeHead(302, { Location: managed.redirect + url.search }); return res.end(); }
        if (managed.error) { res.statusCode = 503; return res.end('Project unavailable (503). Open JSAMPP Panel > Project Portal, start the project and wait until Ready. If startup failed, use the Logs button on its project card.'); }
        if (managed.proxy) return proxyRequest(req, res, managed.proxy, managed.strip ?? managed.prefix);
        if (managed.staticRoot) {
          if (!['GET', 'HEAD'].includes(req.method)) { res.statusCode = 405; return res.end(); }
          const requested = decodeURIComponent(managed.sub); let file;
          try { file = safePath(managed.staticRoot, '.' + requested); if (fs.statSync(file).isDirectory()) file = safePath(managed.staticRoot, path.relative(managed.staticRoot, path.join(file, 'index.html'))); } catch { }
          if ((!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) && managed.spa && !path.extname(requested) && /text\/html/.test(req.headers.accept || '')) { file = safePath(managed.staticRoot, 'index.html'); }
          if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile() || phpSource(file) || blocked(path.relative(managed.staticRoot, file))) { res.statusCode = 404; return res.end('Not found'); }
          res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'); if (req.method === 'HEAD') return res.end(); return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
        }
      }
      if (url.hostname.endsWith('.localhost')) { res.statusCode = 404; return res.end('Unknown project'); }
      let target = path.join(root, rel);
      if (!inside(root, target)) { res.statusCode = 403; return res.end('Forbidden'); }
      // A symlink may exist in any ancestor, including a missing final path.
      let ancestor = target; while (!fs.existsSync(ancestor) && ancestor !== root) ancestor = path.dirname(ancestor);
      if (!checked(ancestor)) { res.statusCode = 403; return res.end('Forbidden'); }
      const { cfg, dir: cfgDir, prefix } = findConfig(target);
      // Only the dedicated PHP listener may use a plain root index.php. Do not
      // opt the whole workspace (including other projects' scripts) into PHP.
      if (phpOnly && /^\/(?:[^/]+\/)?(?:index\.php)?$/i.test(rel)) {
        const index = plainIndex(rel.split('/').length === 3 ? rel.split('/')[1] : '');
        if (index) return await phpRequest(req, res, index, url);
      }
      if (phpOnly && /^\/[^/]+$/.test(rel) && plainIndex(rel.slice(1))) {
        res.writeHead(307, { Location: url.pathname + '/' + url.search });
        return res.end();
      }
      if (nodeOnly && cfg.mode === 'php') { res.statusCode = 404; return res.end('PHP disabled'); }
      if (phpOnly && rel === '/' && cfg.mode !== 'php') return phpHome(res);
      if (phpOnly && (cfg.mode !== 'php' || cfg.proxy)) { res.statusCode = 404; return res.end('Not found'); }
      if (path.basename(target) === 'jsadmin.json') { res.statusCode = 404; return res.end('404 Not Found'); }
      if (cfg.proxy) { const t = new URL(cfg.proxy); if (!['http:', 'https:'].includes(t.protocol) || adminUrl && Number(t.port || (t.protocol === 'https:' ? 443 : 80)) === Number(new URL(adminUrl).port)) { res.statusCode = 403; return res.end('Forbidden upstream'); } return proxyRequest(req, res, cfg.proxy, cfg.keepPrefix ? '' : prefix); }
      // ไฟล์/โฟลเดอร์ที่ขึ้นต้นด้วยจุด (.env, .git, .htaccess …) มักเก็บความลับ — ไม่เสิร์ฟ (เปิดได้ด้วย "allowDotfiles": true ใน jsadmin.json)
      if (!cfg.allowDotfiles && rel.split('/').some((seg) => seg.startsWith('.') && seg !== '.well-known' && seg.length > 1 && seg !== '..')) {
        res.statusCode = 404; return res.end('404 Not Found');
      }

      const isStatic = cfg.mode === 'static';
      const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
      const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
      let found = null;
      // Relative links and Location headers need the PHP directory as their base.
      if (cfg.mode === 'php' && isDir(target) && !url.pathname.endsWith('/')) {
        res.writeHead(307, { Location: url.pathname.replace(/^\/+/, '/') + '/' + url.search });
        return res.end();
      }
      if (cfg.mode === 'php' && /(?:^config\.(?:ai|secrets|defaults)\.php|\.(?:bak|lock|ini)$)/i.test(path.basename(target))) {
        res.statusCode = 404; return res.end('Not found');
      }
      if (isDir(target)) found = (cfg.mode === 'php' ? ['index.php', 'index.html'] : isStatic ? ['index.html'] : INDEXES).map((f) => path.join(target, f)).find(isFile) || null;
      else if (isFile(target)) found = target;
      else if (isStatic && isFile(target + '.html')) found = target + '.html'; // /about -> about.html
      // SPA fallback: เส้นทางที่ไม่มีไฟล์จริงและไม่มีนามสกุล -> ส่ง index.html
      if (!found && cfg.spa && req.method === 'GET' && !path.extname(rel) && /text\/html/.test(req.headers.accept || '')) {
        const f = path.join(cfgDir, cfg.index || 'index.html');
        if (isFile(f)) found = f;
      }
      if (!found && rel === '/' && !phpOnly && !cfg.mode && ['GET', 'HEAD'].includes(req.method)) {
        return welcome(res, 'Node.js', '<p>วาง <code>index.js</code> ในโฟลเดอร์เว็บแล้วโหลดหน้านี้ใหม่ หรือเปิด Project Portal เพื่อเริ่มโปรเจกต์ npm</p>' +
          '<p>ตัวอย่าง <code>echo("Hello from Node.js")</code></p>');
      }
      if (found) found = checked(found);
      if (found && blocked(path.relative(root, found))) found = null;
      if (!found) { res.statusCode = 404; return res.end('404 Not Found'); }

      const ext = path.extname(found).toLowerCase();
      if (phpSource(found)) {
        if (cfg.mode === 'php' && ext === '.php' && inside(cfgDir, found)) return await phpRequest(req, res, found, url);
        res.statusCode = 404; return res.end('Not found');
      }
      const asAsset = isStatic || cfg.mode === 'php' || ASSET_DEST.has(req.headers['sec-fetch-dest'] || '');
      if (EXEC_EXT.includes(ext) && !asAsset) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        const output = await runScript(found, req, res, url);
        if (!res.writableEnded) res.end(output);
      } else {
        res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
        fs.createReadStream(found)
          .on('error', (e) => { log('error', `อ่านไฟล์ไม่ได้: ${e.message}`); res.destroy(); })
          .pipe(res);
      }
    } catch (err) {
      log('error', err.stack || String(err));
      if (!res.headersSent) {
        res.statusCode = err.status || 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      }
      if (!res.writableEnded) res.end('Request failed. Check JSAMPP logs.');
    }
  };
  const server = tlsOptions ? https.createServer({ key: tlsOptions.key, cert: tlsOptions.cert, minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);

  const wsSockets = new Set(); // ซ็อกเก็ต WebSocket ที่ http.closeAllConnections() ไม่ปิดให้
  // WebSocket (เช่น HMR ของ Vite) ผ่านโฟลเดอร์ที่ตั้ง proxy
  server.on('upgrade', (req, socket, head) => {
    if (phpOnly) return socket.destroy();
    try {
      if (!localHost(req.headers.host)) return socket.destroy();
      const u = new URL(req.url, `http://${req.headers.host}`);
      if (/%2f|%5c/i.test(u.pathname) || u.hostname === '127.0.0.1' || u.hostname === '[::1]') return socket.destroy();
      const rel = decodeURIComponent(u.pathname);
      if (blocked(rel) || rel.includes('\\') || rel.startsWith('/jsadmin') || rel.startsWith('/__portal')) return socket.destroy();
      const managed = projects?.route(u.hostname, u.pathname, scheme, port);
      if (managed && !managed.proxy) return socket.destroy();
      if (!managed && u.hostname.endsWith('.localhost')) return socket.destroy();
      const target = path.join(root, rel);
      if (target !== root && !target.startsWith(root + path.sep)) return socket.destroy();
      let ancestor = target; while (!fs.existsSync(ancestor) && ancestor !== root) ancestor = path.dirname(ancestor); if (!checked(ancestor)) return socket.destroy();
      const { cfg, prefix } = managed ? { cfg: { proxy: managed.proxy }, prefix: managed.strip ?? managed.prefix } : findConfig(target);
      if (!cfg.proxy || (nodeOnly && cfg.mode === 'php')) return socket.destroy();
      const t = new URL(cfg.proxy);
      if (!['http:', 'https:'].includes(t.protocol) || adminUrl && Number(t.port || (t.protocol === 'https:' ? 443 : 80)) === Number(new URL(adminUrl).port)) return socket.destroy();
      const upstreamPort = Number(t.port) || (t.protocol === 'https:' ? 443 : 80);
      const up = t.protocol === 'https:' ? tls.connect({ host: t.hostname, port: upstreamPort, servername: t.hostname }) : net.connect(upstreamPort, t.hostname);
      let headText = `${req.method} ${upstreamPath(req.url, cfg.keepPrefix ? '' : prefix, t)} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i].toLowerCase() === 'cookie') continue;
        headText += `${req.rawHeaders[i]}: ${req.rawHeaders[i].toLowerCase() === 'host' ? t.host : req.rawHeaders[i + 1]}\r\n`;
      }
      up.write(headText + '\r\n');
      if (head && head.length) up.write(head);
      socket.pipe(up); up.pipe(socket);
      wsSockets.add(socket); wsSockets.add(up);
      socket.on('close', () => wsSockets.delete(socket)); up.on('close', () => wsSockets.delete(up));
      const close = () => { socket.destroy(); up.destroy(); };
      up.on('error', close); socket.on('error', close);
    } catch { socket.destroy(); }
  });

  return {
    get boundPort() { return server.address()?.port; },
    setSecureContext: options => server.setSecureContext({ key: options.key, cert: options.cert }),
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
    }),
    stop: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
      for (const x of wsSockets) x.destroy();
    }),
  };
}

module.exports = { createJsServer };
