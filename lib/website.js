"use strict";
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const mime = require("./mime");

const publicExtensions = new Set([
  ".html", ".css", ".js", ".mjs", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp",
  ".woff2", ".wasm", ".webmanifest", ".pdf", ".mp4", ".mp3", ".woff", ".ttf", ".otf", ".avif",
]);

function addresses() {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === "IPv4" && !a.internal && a.address !== "0.0.0.0")
    .map(a => a.address);
  return [...new Set([...ips, "127.0.0.1"])];
}

function reply(res, status) {
  res.writeHead(status, { "Cache-Control": "no-store" });
  res.end(http.STATUS_CODES[status]);
}

// Only browser assets from the selected public folder. Never run htdocs scripts.
function asset(root, parts) {
  let file = root;
  for (const part of parts) {
    file = path.join(file, part);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return null;
  }
  const st = fs.statSync(file);
  if (st.isDirectory()) return asset(file, ["index.html"]);
  const ext = path.extname(file).toLowerCase();
  if (!st.isFile() || !mime[ext] || !publicExtensions.has(ext)) return null;
  return file;
}

function staticSite(site, parts, req, res) {
  if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405);
  const root = site.root;
  if (!root || fs.realpathSync(root) !== root) return reply(res, 404);
  let file = asset(root, parts);
  if (!file && site.spa && !path.extname(parts.at(-1) || "") && req.headers.accept?.includes("text/html"))
    file = asset(root, ["index.html"]);
  if (!file) return reply(res, 404);
  res.setHeader("Content-Type", mime[path.extname(file).toLowerCase()]);
  if (req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(file);
  res.on("close", () => stream.destroy());
  stream.on("error", () => res.destroy()).pipe(res);
}

function headersFor(headers) {
  const clean = { ...headers };
  for (const key of ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "forwarded", "x-real-ip", "expect",
    ...String(headers.connection || "").toLowerCase().split(",").map(s => s.trim())]) delete clean[key];
  for (const key of Object.keys(clean)) if (key.startsWith("x-forwarded-")) delete clean[key];
  return clean;
}

function forward(item, req, res) {
  if (!item || item.exited || item.phase !== "run") return reply(res, 503);
  const headers = headersFor(req.headers);
  if (headers.cookie) headers.cookie = headers.cookie.split(";").filter(c => !/^\s*jsadmin_sid=/i.test(c)).join(";");
  headers["x-forwarded-for"] = req.socket.remoteAddress;
  headers["x-forwarded-proto"] = "http";
  const upstream = http.request({
    host: "127.0.0.1", port: item.port, path: req.url, method: req.method,
    agent: false, headers, timeout: 60000,
  }, response => {
    const out = headersFor(response.headers);
    out["x-content-type-options"] = "nosniff";
    res.writeHead(response.statusCode, out);
    response.on("error", () => res.destroy()).pipe(res);
  });
  upstream.on("timeout", () => upstream.destroy());
  upstream.on("error", () => res.headersSent ? res.destroy() : reply(res, 502));
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

function serve(site, req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!site.active || (site.job && site.job.state !== "running")) return reply(res, 503);
  if (!req.url.startsWith("/") || req.url.startsWith("//")) return reply(res, 400);
  const pathname = decodeURIComponent(req.url.split("?")[0]);
  const parts = pathname.split("/").filter(Boolean);
  if (/[\\:\x00-\x1f%]/.test(pathname) ||
      parts.some(p => p.startsWith(".") || /[. ]$/.test(p) || /^(node_modules|jsadmin|__portal|portal)$/i.test(p)))
    return reply(res, 404);
  const api = pathname === site.apiPrefix || pathname.startsWith(site.apiPrefix + "/");
  const service = (api && site.backend) || site.front || (!site.root && site.backend);
  if (service) return forward(service, req, res);
  staticSite(site, parts, req, res);
}

class Website {
  constructor(resolvePath) { this.resolvePath = resolvePath; }
  current = null;
  status() {
    const site = this.current;
    return site?.active ? { id: site.id, url: site.url, paused: !!this.paused } : null;
  }

  async open(projects, id, host, port, reserved) {
    if (this.paused) throw Error("Maintenance in progress");
    if (this.current || projects.closing) throw Error("Close the shared site first.");
    if (!addresses().includes(host)) throw Error("Select an IPv4 address on this computer.");
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || reserved.includes(port))
      throw Error("Choose a separate website port (1024-65535).");
    const p = projects.get(id);
    if (p.error || projects.storageLocks.has(id)) throw Error("Project unavailable.");
    const { services, publicDir, spa, apiPrefix } = p.config;
    const job = services.length ? projects.jobs.get(id) : null;
    const site = { id, job, spa, apiPrefix, url: "http://" + host + ":" + port + "/" };
    for (const s of services) {
      const item = job?.children.get(s.role);
      if (job?.state !== "running" || !item || item.exited || item.port !== s.port || port === item.port)
        throw Error("Start the project first and choose a separate website port.");
      if (item.script !== "start" || s.framework === "Vite")
        throw Error("Use a production start script or a built static site.");
      site[s.role === "backend" ? "backend" : "front"] = item;
    }
    if (publicDir) site.root = this.resolvePath(p.dir, publicDir);
    if (!site.root && !services.length) throw Error("No website configured.");
    const server = http.createServer({ headersTimeout: 15000, requestTimeout: 60000 }, (req, res) => {
      try { if (this.paused) return reply(res, 503); serve(site, req, res); }
      catch { if (res.headersSent) res.destroy(); else reply(res, 404); }
    });
    site.server = server;
    server.setTimeout(65000, socket => socket.destroy());
    this.current = site;
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host, port, exclusive: true }, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      if (this.current !== site || projects.closing) throw Error("Sharing cancelled.");
      site.active = true;
      server.on("error", () => { if (this.current === site) this.close(); });
    } catch (e) {
      if (this.current === site) this.current = null;
      server.close();
      throw e;
    }
  }

  close() {
    const site = this.current;
    if (!site) return;
    this.current = null;
    site.active = false;
    if (site.server.listening) {
      site.server.close();
      site.server.closeAllConnections();
    }
  }
}
module.exports = { Website, addresses };
