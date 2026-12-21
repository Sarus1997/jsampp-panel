"use strict";
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const mime = require("./mime");
const { randomUUID } = require("node:crypto");
const { isIP } = require("node:net");
const { QuickTunnel } = require("./quick-tunnel");

const publicExtensions = new Set([
  ".html", ".css", ".js", ".mjs", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp",
  ".woff2", ".wasm", ".webmanifest", ".pdf", ".mp4", ".mp3", ".woff", ".ttf", ".otf", ".avif",
]);

// Adapter order is not a routing preference. Windows often lists WSL first.
// Keep virtual networks selectable, but never suggest one for a phone on Wi-Fi.
function shareInterfaces(interfaces = os.networkInterfaces()) {
  const choices = [{ address: "127.0.0.1", name: "", kind: "local" }];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (!entry || entry.internal || !["IPv4", 4].includes(entry.family)) continue;
      const address = entry.address;
      if (!address || address === "0.0.0.0" || address.startsWith("127.")) continue;
      const virtual = /vEthernet|Hyper-V|WSL|virtual|VMware|vbox|Docker|VPN|WireGuard|Tailscale|ZeroTier|Loopback|^Local Area Connection\*|^(?:tun|tap|utun|wg|vmnet|veth|br-|virbr|bridge|hamachi|zt)/i.test(name);
      const privateIP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
      const kind = virtual ? "virtual" : address.startsWith("169.254.") ? "link"
        : privateIP ? "lan" : "other";
      choices.push({ address, name, kind });
    }
  }
  const priority = { lan: 0, local: 1, virtual: 2, link: 3, other: 4 };
  const rank = item => {
    if (item.kind === "lan" && /^(wi-?fi|wlan|wireless|wlp)/i.test(item.name)) return -2;
    if (item.kind === "lan" && /^(ethernet|eth\d|en\d|enp)/i.test(item.name)) return -1;
    return priority[item.kind];
  };
  choices.sort((a, b) => rank(a) - rank(b));
  const seen = new Set();
  return choices.filter(item => {
    if (seen.has(item.address)) return false;
    seen.add(item.address);
    return true;
  });
}

function addresses() {
  return shareInterfaces().map(item => item.address);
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

function forward(item, req, res, internet) {
  if (!item || item.exited || item.phase !== "run") return reply(res, 503);
  const headers = headersFor(req.headers);
  if (headers.cookie) headers.cookie = headers.cookie.split(";").filter(c => !/^\s*jsadmin_sid=/i.test(c)).join(";");
  if (internet) {
    const visitor = req.headers["cf-connecting-ip"];
    if (typeof visitor === "string" && isIP(visitor)) headers["x-forwarded-for"] = visitor;
    headers["x-forwarded-host"] = req.headers.host;
  } else headers["x-forwarded-for"] = req.socket.remoteAddress;
  headers["x-forwarded-proto"] = internet ? "https" : "http";
  const upstream = http.request({
    host: "127.0.0.1", port: item.port, path: req.url, method: req.method,
    agent: false, headers, timeout: 60000,
  }, response => {
    const out = headersFor(response.headers);
    out["x-content-type-options"] = "nosniff";
    if (internet) out["cache-control"] = "private, no-store";
    res.writeHead(response.statusCode, out);
    response.on("error", () => res.destroy()).pipe(res);
  });
  upstream.on("timeout", () => upstream.destroy());
  upstream.on("error", () => res.headersSent ? res.destroy() : reply(res, 502));
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

function serve(site, req, res, internet) {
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
  if (service) return forward(service, req, res, internet);
  staticSite(site, parts, req, res);
}

class Website {
  constructor(resolvePath, createTunnel = () => new QuickTunnel()) {
    this.resolvePath = resolvePath;
    this.createTunnel = createTunnel;
  }
  sites = new Map();
  allPaused = false;
  has(id) { return this.sites.has(id); }
  list() {
    return Array.from(this.sites.keys(), id => this.status(id)).filter(Boolean);
  }
  status(id) {
    const site = id === undefined ? this.sites.values().next().value : this.sites.get(id);
    return site?.active ? { id: site.id, url: site.url, paused: !!this.paused,
      suspended: site.suspended, allPaused: this.allPaused,
      session: site.session, internet: site.tunnel.status(),
      recovering: !!site.job && site.job.state !== "running" } : null;
  }
  checked(id, session) {
    const site = this.sites.get(id);
    if (!site?.active || site.session !== session)
      throw Error("Sharing changed. Refresh and try again.");
    return site;
  }
  disconnect(site) {
    site.server.closeAllConnections();
    site.tunnel.session?.server.closeAllConnections();
  }
  disconnectAll() {
    for (const site of this.sites.values()) this.disconnect(site);
  }
  suspend(id, session, value) {
    if (typeof value !== "boolean") throw Error("Invalid pause setting.");
    const site = this.checked(id, session);
    site.suspended = value;
    if (value) this.disconnect(site);
  }
  // A global pause must never clear a website's individual pause.
  group(action, sessions) {
    const requested = new Set(Array.isArray(sessions) ? sessions : []);
    if (!Array.isArray(sessions) || !sessions.length ||
        sessions.length !== this.sites.size || requested.size !== sessions.length ||
        [...this.sites.values()].some(site => !site.active || !requested.has(site.session)))
      throw Error("Sharing changed. Refresh and try again.");
    if (action === "close") return this.close();
    if (action !== "pause" && action !== "resume") throw Error("Unknown action.");
    this.allPaused = action === "pause";
    if (this.allPaused) this.disconnectAll();
  }
  internet(id, session, enable) {
    const site = this.checked(id, session);
    if (!enable) return site.tunnel.close();
    if (this.paused || this.allPaused || site.suspended || (site.job && site.job.state !== "running"))
      throw Error("Wait for the project to be ready.");
    // Only this site's filtered handler is reachable. A browser cannot supply an origin URL.
    site.tunnel.open(this.listener(site, true));
  }
  listener(site, internet = false) {
    const server = http.createServer({ headersTimeout: 15000, requestTimeout: 60000 }, (req, res) => {
      try {
        if (this.paused || this.allPaused || site.suspended || this.sites.get(site.id) !== site)
          return reply(res, 503);
        if (internet) {
          if (site.tunnel.session?.server !== server || site.tunnel.state !== "ready")
            return reply(res, 503);
          req.headers.host = new URL(site.tunnel.url).hostname;
          res.setHeader("Cache-Control", "private, no-store");
        }
        serve(site, req, res, internet);
      } catch { if (res.headersSent) res.destroy(); else reply(res, 404); }
    });
    server.setTimeout(65000, socket => socket.destroy());
    return server;
  }
  // Keep the same listener only during recovery in this session. A manual
  // stop or unshare removes the site, so retries cannot publish a site again.
  resume(id, job) {
    const site = this.sites.get(id);
    if (!site) return;
    for (const key of ["backend", "front"]) {
      const old = site[key];
      if (!old) continue;
      const item = job.children.get(old.role);
      if (item?.script !== "start" || item.exited || item.port !== old.port) return this.close(id);
      site[key] = item;
    }
    site.job = job;
  }

  async open(projects, id, host, port, reserved) {
    if (this.paused) throw Error("Maintenance in progress");
    if (this.has(id) || projects.closing) throw Error("Project already shared or server stopping.");
    if (this.allPaused) throw Error("Resume website sharing first.");
    if (!addresses().includes(host)) throw Error("Select an IPv4 address on this computer.");
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || reserved.includes(port))
      throw Error("Choose a separate website port (1024-65535).");
    if ([...this.sites.values()].some(s => s.port === port))
      throw Error("Website port already assigned. Choose a different port.");
    const p = projects.get(id);
    if (p.error || projects.storageLocks.has(id)) throw Error("Project unavailable.");
    const { services, publicDir, spa, apiPrefix } = p.config;
    const job = services.length ? projects.jobs.get(id) : null;
    const site = { id, job, spa, apiPrefix, port, session: randomUUID(),
      suspended: false, tunnel: this.createTunnel(), url: "http://" + host + ":" + port + "/" };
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
    const server = this.listener(site);
    site.server = server;
    this.sites.set(id, site);
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host, port, exclusive: true }, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      if (this.sites.get(id) !== site || projects.closing || this.paused) throw Error("Sharing cancelled.");
      site.active = true;
      server.on("error", () => { if (this.sites.get(id) === site) this.close(id); });
    } catch (e) {
      if (this.sites.get(id) === site) this.sites.delete(id);
      server.close();
      throw e;
    }
  }

  close(id) {
    if (id === undefined) {
      for (const key of this.sites.keys()) this.close(key);
      return;
    }
    const site = this.sites.get(id);
    if (!site) return;
    this.sites.delete(id);
    if (!this.sites.size) this.allPaused = false;
    site.active = false;
    site.tunnel.close();
    if (site.server.listening) {
      site.server.close();
      site.server.closeAllConnections();
    }
  }
}
module.exports = { Website, addresses, shareInterfaces };
