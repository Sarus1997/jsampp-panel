"use strict";
const http = require("node:http");
const { shareInterfaces } = require("./website");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
function createControlServer({
  port,
  projects,
  adminDir,
  maria,
  ui,
  log,
  handleAdmin,
  extensions = null,
}) {
  let token = crypto.randomBytes(32).toString("hex");
  const origin = `http://127.0.0.1:${port}`;
  const send = (res, status, data) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify(data));
  };
  async function body(req) {
    let n = 0;
    const a = [];
    for await (const c of req) {
      n += c.length;
      if (n > 65536) throw Error("Request too large");
      a.push(c);
    }
    return JSON.parse(Buffer.concat(a).toString() || "{}");
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (req.headers.host !== `127.0.0.1:${port}`)
      return send(res, 403, { error: "Forbidden host" });
    if (req.headers.origin && req.headers.origin !== origin)
      return send(res, 403, { error: "Forbidden origin" });
    if (
      req.headers["sec-fetch-site"] === "cross-site" &&
      req.headers["sec-fetch-mode"] !== "navigate"
    )
      return send(res, 403, { error: "Forbidden site" });
    try {
      const url = new URL(req.url, origin);
      const p = url.pathname;
      if (p === "/jsadmin" || p.startsWith("/jsadmin/"))
        return await handleAdmin({ req, res, url, maria, adminDir, ui, log });
      if (!projects && !extensions) return send(res, 404, { error: "Portal offline" });
      if (p === "/" || p === "/portal") {
        res.writeHead(302, { Location: "/portal/" });
        return res.end();
      }
      const files = {
        "/portal/preferences.js": [
          "preferences.js",
          "text/javascript; charset=utf-8",
        ],
        "/portal/runtime-manager.js": [
          "runtime-manager.js",
          "text/javascript; charset=utf-8",
        ],
        "/portal/runtime-manager.css": [
          "runtime-manager.css",
          "text/css; charset=utf-8",
        ],
        "/portal/": ["index.html", "text/html; charset=utf-8"],
        "/portal/portal.css": ["portal.css", "text/css; charset=utf-8"],
        "/portal/portal.js": ["portal.js", "text/javascript; charset=utf-8"],
        "/portal/tools.js": ["tools.js", "text/javascript; charset=utf-8"],
      };
      if (files[p] && req.method === "GET") {
        const [f, type] = files[p];
        res.setHeader("Content-Type", type);
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        );
        return res.end(
          await fs.promises.readFile(path.join(__dirname, "..", "portal", f)),
        );
      }
      if (!p.startsWith("/portal/api/"))
        return send(res, 404, { error: "Not found" });
      const auth = Buffer.from(req.headers.authorization || "");
      const expected = Buffer.from("Bearer " + token);
      if (
        auth.length !== expected.length ||
        !crypto.timingSafeEqual(auth, expected)
      )
        return send(res, 401, {
          error: "Open Portal from JSAMPP Panel to authorize this session.",
        });
      if (req.method === "GET" && p === "/portal/api/projects") {
        const networks = shareInterfaces();
        return send(res, 200, {
          projects: projects.portalSummary ? projects.portalSummary(extensions?.localPorts?.()) : projects.summary(),
          webPort: projects.port,
          sharing: projects.website?.status() || null,
          sharedSites: projects.website?.list() || [],
          reservedPorts: [port, projects.port, maria?.port, 3306].filter(Number.isInteger),
          shareHosts: networks.map(item => item.address),
          shareInterfaces: networks,
        });
      }
      if (extensions && req.method === "GET" && p === "/portal/api/tools")
        return send(res, 200, {
          runtimes: await extensions.runtimes.status(),
          backup: extensions.backup.status(),
          https: extensions.https.status(),
          plugins: extensions.plugins.list(),
        });
      if (extensions && req.method === "GET" && p === "/portal/api/releases")
        return send(res, 200, {
          releases: await extensions.runtimes.releases(
            url.searchParams.get("force") === "1",
          ),
        });
      if (
        req.method !== "POST" ||
        req.headers.origin !== origin ||
        !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")
      )
        return send(res, 403, { error: "Invalid request" });
      const b = await body(req);
      if (extensions && p.startsWith("/portal/api/tools/")) {
        const x = extensions,
          action = p.slice("/portal/api/tools/".length);
        let result;
        if (action.startsWith("runtime-"))
          await (x.manageNode ? x.manageNode(action.slice(8), b.version) : x.runtimes.manage(action.slice(8), b.version));
        else if (action === "backup-config") result = x.backup.configure(b);
        else if (action === "backup-run") result = await x.backup.run();
        else if (action === "https-enable")
          result = await x.https.enable(b.port);
        else if (action === "https-disable") await x.https.disable();
        else if (action === "plugin-install") x.plugins.install(b.manifest);
        else if (action === "plugin-enable") x.plugins.enable(b.id, b.enabled);
        else if (action === "plugin-remove") x.plugins.remove(b.id);
        else if (action === "plugin-create")
          result = x.plugins.create(b.id, b.template, b.name);
        else if (action === "database-provision")
          result = await x.provision(b.id, b.role);
        else return send(res, 404, { error: "Not found" });
        return send(res, 200, { ok: true, result });
      }
      if (p === "/portal/api/sharing-group") {
        if (b.confirm !== true) throw Error("Confirm group action first.");
        projects.website.group(b.action, b.sessions);
        return send(res, 200, { ok: true });
      }
      if (typeof b.id !== "string") throw Error("Project required");
      if (p === "/portal/api/share") {
        if (b.confirm !== true) throw Error("Confirm website sharing first.");
        await projects.website.open(projects, b.id, b.host, b.port, [port, projects.port, maria?.port, 3306]);
      } else if (p === "/portal/api/internet") {
        if (typeof b.enable !== "boolean" || (b.enable && b.confirmPublic !== true))
          throw Error("Confirm public access first.");
        projects.website.internet(b.id, b.session, b.enable);
      } else if (p === "/portal/api/share-pause") {
        projects.website.suspend(b.id, b.session, b.suspended);
      } else if (p === "/portal/api/unshare") {
        if (!projects.website.has(b.id)) throw Error("No matching shared website.");
        if (b.session !== undefined) projects.website.checked(b.id, b.session);
        projects.website.close(b.id);
      } else if (p === "/portal/api/services")
        projects.configureServices(b.id, b.policy, b.trust === true);
      else if (p === "/portal/api/prepare-share")
        await projects.prepareShare(b.id, { trust: b.trust === true });
      else if (p === "/portal/api/start")
        await projects.start(b.id, { trust: b.trust === true });
      else if (p === "/portal/api/stop") await projects.stop(b.id);
      else if (p === "/portal/api/config") projects.save(b.id, b.config);
      else return send(res, 404, { error: "Not found" });
      return send(res, 200, { ok: true });
    } catch (e) {
      log("warn", "Control request: " + e.message);
      if (!res.headersSent) send(res, 400, { error: e.message });
      else res.end();
    }
  });
  return {
    get url() { return origin + "/portal/#" + token; },
    setPortal(next, services = null) {
      projects?.website?.close();
      projects = next;
      extensions = services;
      token = crypto.randomBytes(32).toString("hex");
    },
    adminUrl: origin + "/jsadmin/",
    start: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        projects?.website?.close();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
module.exports = { createControlServer };
