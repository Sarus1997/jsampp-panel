"use strict";
// Local, explicitly trusted npm projects. A process supervisor, not an OS sandbox.
const fs = require("node:fs");
const { Website } = require("./website");
const { findCgi, phpDirectory } = require("./php");
const { ServiceMonitor, options } = require("./service-monitor");
const path = require("node:path");
const crypto = require("node:crypto");
const net = require("node:net");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const has = (f) => fs.existsSync(f);
// Keep existing projects readable on case-sensitive filesystems.
function projectConfigName(dir) {
  const name = "jsampp-project.json";
  const alternate = "JSAMPP-project.json";
  return !has(path.join(dir, name)) && has(path.join(dir, alternate))
    ? alternate
    : name;
}
const inside = (root, file) => {
  const r = path.relative(root, file);
  return (
    r === "" ||
    (!r.startsWith(".." + path.sep) && r !== ".." && !path.isAbsolute(r))
  );
};
function safePath(root, rel) {
  const file = path.resolve(root, rel);
  if (!inside(root, file)) throw Error("Path outside project");
  const real = fs.realpathSync(file);
  if (!inside(fs.realpathSync(root), real))
    throw Error("Symlink outside project");
  return real;
}
const slug = (name) =>
  (name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "project") +
  "-" +
  crypto.createHash("sha256").update(name).digest("hex").slice(0, 8);
const isDir = (p) => {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};
function reachable(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(500);
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
    s.once("timeout", () => done(false));
  });
}
const scriptOK = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/.test(s);
function packageAt(dir) {
  try {
    return json(safePath(dir, "package.json"));
  } catch {
    return null;
  }
}
// A prepared run can use different scripts from the saved development settings.
function shareMode(p, job) {
  if (p.error) return null;
  const services = p.config.services;
  if (!services.length) return "ready";
  if (services.some(s => s.framework === "Vite")) return "static-only";
  if (job?.state === "running" && services.every(s => job.children.get(s.role)?.script === "start"))
    return "ready";
  const next = services.some(s => s.framework === "Next.js");
  if (!next && services.every(s => s.script === "start")) return null;
  for (const s of services) {
    const scripts = packageAt(path.join(p.dir, s.dir))?.scripts;
    if (typeof scripts?.start !== "string" || !scripts.start.trim()) return "missing-start";
    if (s.framework === "Next.js" && (typeof scripts.build !== "string" || !scripts.build.trim()))
      return "missing-build";
  }
  return "prepare";
}
function discoverService(dir, role, relative, offset) {
  const pkg = packageAt(dir);
  if (!pkg) return null;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const framework = deps.next
    ? "Next.js"
    : deps.vite
      ? "Vite"
      : deps.nuxt
        ? "Nuxt"
        : deps.express
          ? "Express"
          : deps.fastify
            ? "Fastify"
            : "Node.js";
  const script =
    ["dev", "start", "serve"].find(
      (k) => typeof pkg.scripts?.[k] === "string",
    ) || "";
  const match = String(pkg.scripts?.[script] || "").match(
    /(?:^|\s)(?:-p|--port)(?:\s+|=)(\d{4,5})(?:\s|$)/,
  );
  const port =
    match && Number(match[1]) >= 1024 && Number(match[1]) <= 65535
      ? Number(match[1])
      : offset;
  return {
    role,
    dir: relative,
    framework,
    script,
    port,
    env: {},
    install: true,
  };
}
// Read an installed/locked Next engine without executing project code.
function nextInfo(base, cwd) {
  let dir = cwd;
  while (inside(base, dir)) {
    const pkg = path.join(dir, "node_modules", "next", "package.json");
    const cli = path.join(dir, "node_modules", "next", "dist", "bin", "next");
    const shim = path.join(
      dir,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "next.cmd" : "next",
    );
    if (has(pkg) && has(cli) && has(shim)) {
      try {
        return { installed: true, engine: json(pkg).engines?.node || "" };
      } catch { }
    }
    if (dir === base) break;
    dir = path.dirname(dir);
  }
  let engine = "";
  try {
    engine =
      json(path.join(cwd, "package-lock.json")).packages?.["node_modules/next"]
        ?.engines?.node || "";
  } catch { }
  return { installed: false, engine };
}
function minimumNode(engine) {
  // Only evaluate an exact lower-bound expression; npm handles complex ranges.
  const m = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(engine || "");
  return m ? m.slice(1).map(Number) : null;
}
function versionTooOld(version, engine) {
  const min = minimumNode(engine),
    v = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version || "");
  if (!min || !v) return false;
  const ver = v.slice(1).map(Number);
  for (let i = 0; i < 3; i++) {
    if (ver[i] !== min[i]) return ver[i] < min[i];
  }
  return false;
}
function failureHint(text) {
  if (/Failed to fetch .* from Google Fonts/i.test(text))
    return "Next.js could not download Google Fonts. Check internet or proxy access, or use next/font/local.";
  if (/EADDRINUSE|address already in use|port \d+ already in use/i.test(text))
    return "Port conflict: choose an unused port in Project Settings.";
  if (
    /EBADENGINE|Node\.js version|requires Node|unsupported engine|Node runtime.*(?:required|too old)/i.test(
      text,
    )
  )
    return "Node.js incompatible: choose a compatible LTS in Workspace Tools and Project Settings.";
  if (/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EAI_FAIL/i.test(text))
    return "Network or npm registry connection failed; check internet access and retry.";
  if (
    /not recognized|command not found|Cannot find module|MODULE_NOT_FOUND|missing dependencies|npm install failed|npm ci/i.test(
      text,
    )
  )
    return "Dependency or executable missing: check Node runtime, npm install output and project settings.";
  if (/SWC|Turbopack|native binding/i.test(text))
    return "Next.js native compiler failed; check Node architecture, Next.js dependencies and the compiler error in Logs.";
  if (
    /unable to acquire lock|another instance.*running|\.next.*lock/i.test(text)
  )
    return "Another Next.js instance may be running; stop it before retrying.";
  return "Read the last error in Logs, correct the project settings and retry.";
}
function cleanConfig(base, input) {
  if (
    !input ||
    typeof input !== "object" ||
    !Array.isArray(input.services) ||
    input.services.length > 2
  )
    throw Error("Invalid services");
  const services = input.services.map((s) => {
    if (
      !["frontend", "backend", "app"].includes(s.role) ||
      typeof s.dir !== "string" ||
      !scriptOK(s.script)
    )
      throw Error("Invalid role, folder or npm script");
    const dir = safePath(base, s.dir);
    const pkg = packageAt(dir);
    if (typeof pkg?.scripts?.[s.script] !== "string")
      throw Error(`Script ${s.script} not found in ${s.dir}`);
    const port = Number(s.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error("Port must be 1024–65535");
    const env = Object.create(null);
    for (const [k, v] of Object.entries(s.env || {})) {
      if (
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ||
        typeof v !== "string" ||
        v.length > 8192 ||
        /^(path|port|host|hostname|node_options|electron_run_as_node|npm_config_.*|__proto__|constructor|prototype)$/i.test(
          k,
        )
      )
        throw Error("Invalid environment variable: " + k);
      env[k] = v;
    }
    const runtime = s.runtime || "auto";
    if (
      !["system", "auto"].includes(runtime) &&
      !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(runtime)
    )
      throw Error("Invalid Node runtime");
    return {
      runtime,
      role: s.role,
      dir: path.relative(base, dir) || ".",
      framework: discoverService(dir, s.role, ".", port).framework,
      script: s.script,
      port,
      env,
      install: s.install !== false,
    };
  });
  if (
    new Set(services.map((s) => s.port)).size !== services.length ||
    new Set(services.map((s) => s.role)).size !== services.length ||
    (services.some((s) => s.role === "app") && services.length > 1)
  )
    throw Error("Duplicate or incompatible services");
  const publicDir = typeof input.publicDir === "string" ? input.publicDir : "";
  if (publicDir) {
    const dir = safePath(base, publicDir);
    if (!fs.statSync(dir).isDirectory() || !has(path.join(dir, "index.html")))
      throw Error("Public folder needs index.html");
    if (services.some((s) => inside(dir, safePath(base, s.dir))))
      throw Error("Public folder must not contain Node service source");
  }
  const apiPrefix = input.apiPrefix || "/api";
  if (!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(apiPrefix))
    throw Error("Invalid API prefix");
  const mount = input.mount === "path" ? "path" : "host";
  return {
    services,
    publicDir,
    spa: input.spa !== false,
    apiPrefix,
    mount,
    keepPrefix: !!input.keepPrefix,
  };
}
function fingerprint(p, production) {
  const hash = crypto.createHash("sha256").update(JSON.stringify([p.dir, p.config, production]));
  for (const s of p.config.services) {
    const d = safePath(p.dir, s.dir);
    for (const name of ["package.json", "package-lock.json"]) {
      if (has(path.join(d, name))) hash.update(fs.readFileSync(safePath(d, name)));
    }
  }
  return hash.digest("hex");
}
class Projects {
  website = new Website(safePath);
  storageLocks = new Set();
  constructor({ root, port, log = () => { }, runtimes = null,
    policies = {}, savePolicies = () => {}, activity = () => {} }) {
    this.root = fs.realpathSync(root);
    this.port = port;
    this.log = log;
    this.runtimes = runtimes;
    this.jobs = new Map();
    this.approved = new Map();
    this.closing = false;
    this.monitor = new ServiceMonitor(this);
    this.policies = policies;
    this.savePolicies = savePolicies;
    this.activity = activity;
    this.retryDelays = [5000, 15000, 60000];
  }
  policyKey(id) {
    return crypto.createHash("sha256").update(path.join(this.root, id)).digest("hex");
  }
  configureServices(id, input, trust) {
    const p = this.get(id), j = this.jobs.get(id);
    if (this.closing || this.maintenance || p.error || !p.config.services.length || j?.retryAt)
      throw Error("Project unavailable");
    const policy = options(input);
    const key = this.policyKey(id), old = this.policies[key];
    if (policy.startup !== "off") {
      if (!trust) throw Error("Confirm trust before enabling unattended startup.");
      const production = policy.startup === "production";
      if (production && shareMode(p) !== "prepare") throw Error("Production scripts unavailable");
      policy.approval = fingerprint(p, production);
    }
    this.policies[key] = policy;
    try { this.savePolicies(); }
    catch (e) {
      if (old) this.policies[key] = old;
      else delete this.policies[key];
      throw e;
    }
    if (j) {
      j.policy = options(policy);
      j.overLimit = 0;
      j.health = null;
      j.checkedAt = Date.now();
    }
  }
  async startSelected() {
    for (const p of this.scan()) {
      if (this.closing) return;
      const policy = this.policies[this.policyKey(p.id)];
      if (!policy?.approval || policy.startup === "off" || this.jobs.has(p.id)) continue;
      try {
        await this.start(p.id, { production: policy.startup === "production", approval: policy.approval });
      } catch (e) {
        const j = { id: p.id, logs: [], children: new Map() };
        this.failJob(j, null, "startup", e);
        this.jobs.set(p.id, j);
        this.log("warn", p.name + ": " + e.message);
      }
    }
  }
  async interrupt(j, phase, reason, service = null) {
    if (j.cancelled || this.jobs.get(j.id) !== j || this.closing) return;
    const now = Date.now(), id = j.id;
    const attempts = j.attempts.filter(at => now - at < 600000);
    const retry = j.policy.restart && (j.state === "running" || attempts.length > 0)
      && attempts.length < this.retryDelays.length && !this.maintenance;
    this.failJob(j, service, phase, Error(reason));
    if (j.policy.restart && attempts.length >= this.retryDelays.length)
      this.write(j, "[JSAMPP] Restart limit reached. Check logs and retry manually.");
    if (retry) j.retryAt = now + this.retryDelays[attempts.length];
    await this.stop(id, true);
    if (!j.retryAt || this.closing || this.jobs.get(id) !== j) return;
    if (j.children.size) {
      j.retryAt = null;
      this.website.close(id);
      return;
    }
    // Backoff starts once process cleanup finishes, not when the crash occurs.
    j.retryAt = Date.now() + this.retryDelays[attempts.length];
    j.state = "starting";
    j.message = "Waiting to restart…";
    this.write(j, "[JSAMPP] Restart queued: " + reason);
    j.retryTimer = setTimeout(async () => {
      if (!j.retryAt || this.closing || this.jobs.get(id) !== j) return;
      j.retryAt = null;
      try {
        await this.start(id, { production: j.production, approval: j.key, previous: j });
      } catch (e) {
        this.failJob(j, null, "restart", e);
        this.website.close(id);
      }
    }, Math.max(0, j.retryAt - Date.now()));
    j.retryTimer.unref();
  }
  scan() {
    const projects = [];
    for (const name of fs.readdirSync(this.root).sort()) {
      if (
        name.startsWith(".") ||
        ["node_modules", "jsadmin", "__portal"].includes(name)
      )
        continue;
      const dir = path.join(this.root, name);
      if (!isDir(dir)) continue;
      let legacy = {};
      try {
        legacy = json(safePath(dir, "jsadmin.json"));
      } catch { }
      if (legacy?.mode === "php" && !has(path.join(dir, projectConfigName(dir)))) continue;
      const start =
        20000 +
        (parseInt(
          crypto.createHash("sha256").update(name).digest("hex").slice(0, 4),
          16,
        ) %
          10000) *
        2;
      const front = ["frontend", "client", "web"].find(
        (n) => isDir(path.join(dir, n)) && packageAt(path.join(dir, n)),
      );
      const back = ["backend", "server", "api"].find(
        (n) => isDir(path.join(dir, n)) && packageAt(path.join(dir, n)),
      );
      const services =
        front || back
          ? [
            front &&
            discoverService(
              path.join(dir, front),
              "frontend",
              front,
              start,
            ),
            back &&
            discoverService(
              path.join(dir, back),
              "backend",
              back,
              start + 1,
            ),
          ].filter(Boolean)
          : [discoverService(dir, "app", ".", start)].filter(Boolean);
      let publicDir = "";
      if (!services.some((s) => s.role !== "backend"))
        publicDir =
          [
            "frontend/dist",
            "frontend/build",
            "frontend/out",
            "frontend",
            "dist",
            "build",
            "out",
            ".",
          ].find((n) => {
            try {
              return has(safePath(dir, path.join(n, "index.html")));
            } catch {
              return false;
            }
          }) || "";
      const configName = projectConfigName(dir);
      const configFile = path.join(dir, configName);
      const managed =
        services.length || publicDir || has(configFile) || front || back;
      if (!managed) continue;
      let config = {
        services,
        publicDir,
        spa: legacy.spa !== false,
        apiPrefix: "/api",
        mount: legacy.keepPrefix || legacy.mode === "static" ? "path" : "host",
        keepPrefix: !!legacy.keepPrefix,
      };
      let error = "";
      try {
        const candidate = has(configFile)
          ? json(safePath(dir, configName))
          : config;
        config = cleanConfig(dir, candidate);
      } catch (e) {
        error = e.message;
      }
      const host = slug(name) + ".localhost";
      const url =
        config.mount === "path"
          ? `http://localhost:${this.port}/${encodeURIComponent(name)}/`
          : `http://${host}:${this.port}/`;
      projects.push({ id: name, name, dir, host, url, config, error });
    }
    return projects;
  }
  get(id) {
    const p = this.scan().find((x) => x.id === id);
    if (!p) throw Error("Project not found");
    return p;
  }
  // Keep display-only entries out of the Node supervisor, routing and sharing.
  portalSummary({php, python} = {}) {
    const list = this.summary();
    const known = new Set(list.map(p => p.id));
    for (const entry of fs.readdirSync(this.root, {withFileTypes:true})) {
      const name = entry.name;
      if (!entry.isDirectory() || entry.isSymbolicLink() || known.has(name) ||
          name.startsWith(".") || /^(node_modules|jsadmin|__portal)$/i.test(name)) continue;
      const dir = path.join(this.root,name);
      const file = item => fs.lstatSync(path.join(dir,item), {throwIfNoEntry:false})?.isFile();
      let kind = "folder", port, suffix = encodeURIComponent(name)+"/";
      try {
        if (file("index.php") && (!file("jsadmin.json") || json(safePath(dir,"jsadmin.json")).mode === "php")) {
          kind = "PHP";
          port = php;
        } else if (name === "python" && file("app.py")) {
          kind = "Python";
          port = python;
          suffix = "";
        } else if (["index.js","index.ts","index.jsx","index.tsx","index.mjs","index.jhtml"].some(file)) {
          kind = "Node.js";
          port = this.port;
        } else if (!fs.readdirSync(dir).length) kind = "empty";
      } catch { /* An unreadable folder should not hide the rest of the workspace. */ }
      list.push({id:name, name, localKind:kind, processes:[], config:{services:[]},
        state:port ? "running" : kind === "empty" || kind === "folder" ? "incomplete" : "stopped",
        url:port ? "http://localhost:"+port+"/"+suffix : null});
    }
    return list;
  }
  summary() {
    return this.scan().map((p) => {
      const j = this.jobs.get(p.id);
      return {
        ...p,
        shareMode: shareMode(p, j),
        servicesPolicy: options(this.policies[this.policyKey(p.id)]),
        canPrepare: shareMode(p) === "prepare",
        since: j?.state === "running" ? j.since : null,
        retryAt: j?.retryAt || null,
        restartCount: j?.restartCount || 0,
        health: j?.state === "running" ? j.health : null,
        metrics: j?.state === "running" && j.usage
          ? { cpu: j.usage.cpu, bytes: j.usage.bytes, at: j.usage.at }
          : null,
        metricsUnavailable: j?.state === "running" && !!j.sampled && !j.usage,
        state:
          j?.state ||
          (p.error
            ? "error"
            : p.config.services?.length
              ? "stopped"
              : "static"),
        message: j?.message || p.error,
        diagnostic: j?.diagnostic || null,
        cleaning: !!j?.cleaning,
        processes: [...(j?.children?.values() || [])].map((c) => ({
          role: c.role,
          pid: c.child.pid,
          port: c.port,
          phase: c.phase,
          script: c.script,
        })),
        logs: j?.logs || [],
      };
    });
  }
  save(id, input) {
    if (this.maintenance) throw Error("Maintenance in progress");
    if (this.website.has(id)) throw Error("Stop sharing before editing.");
    if (this.closing) throw Error("Server stopping");
    const p = this.get(id);
    if (
      this.jobs.get(id)?.cleaning ||
      this.jobs.get(id)?.children.size ||
      ["starting", "stopping"].includes(this.jobs.get(id)?.state)
    )
      throw Error("Stop project before configuring");
    const cfg = cleanConfig(p.dir, input);
    const dest = path.join(p.dir, projectConfigName(p.dir));
    const tmp = dest + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    try {
      fs.renameSync(tmp, dest);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    this.approved.delete(id);
    return cfg;
  }
  write(j, text) {
    const clean = String(text)
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
      .slice(0, 4000);
    j.logs.push(clean);
    this.activity(j.id, clean);
    if (j.logs.length > 200) j.logs.shift();
  }
  runtimeInUse(version) {
    return [...this.jobs.values()].some(
      (j) =>
        j.runtimes?.has(version) &&
        (j.cleaning ||
          j.children.size ||
          ["starting", "running", "stopping"].includes(j.state)),
    );
  }
  runtimeFor(p, s) {
    const cwd = safePath(p.dir, s.dir);
    const env = {
      ...process.env,
      ...s.env,
      PORT: String(s.port),
      HOST: "127.0.0.1",
      HOSTNAME: "127.0.0.1",
      BROWSER: "none",
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const rt =
      s.runtime && s.runtime !== "system"
        ? this.runtimes?.resolve(s.runtime)
        : null;
    if (s.runtime && !["system", "auto"].includes(s.runtime) && !rt)
      throw Error("Runtime manager unavailable");
    const pk = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
    // Let npm scripts invoke the panel's PHP CLI without changing Windows PATH.
    if (process.platform === "win32" && !Object.keys(s.env || {}).some(k => k.toLowerCase() === "path")) {
      const cgi = findCgi();
      if (cgi && has(path.join(path.dirname(cgi), "php.exe"))) {
        const phpDir = phpDirectory(cgi);
        env.JSAMPP_PHP_DIR = phpDir.replaceAll("\\", "/");
        env[pk] = phpDir + path.delimiter + (env[pk] || "");
      }
    }
    if (rt) env[pk] = rt.bin + path.delimiter + (env[pk] || "");
    return { cwd, env, rt };
  }
  async checkNext(j, p, s, context) {
    if (s.framework !== "Next.js") return;
    const { cwd, env, rt } = context;
    let version;
    try {
      version = (
        await run(
          rt ? rt.node : process.platform === "win32" ? "node.exe" : "node",
          ["--version"],
          { cwd, env, windowsHide: true, timeout: 5000 },
        )
      ).stdout.trim();
    } catch {
      throw Error(
        "Node.js executable not found; install Node.js in Workspace Tools or select a valid runtime",
      );
    }
    const { engine } = nextInfo(p.dir, cwd);
    this.write(
      j,
      `[${s.role}] Node ${version}; Next.js engine ${engine || "not specified"}; runtime ${s.runtime || "auto"}`,
    );
    if (versionTooOld(version, engine))
      throw Error(
        `Node runtime ${version} too old for Next.js (requires Node ${engine})`,
      );
  }
  failJob(j, s, phase, error) {
    const message = String(error?.message || error);
    const tail = j.logs.slice(-12).join("\n");
    j.state = "error";
    j.message = message;
    j.diagnostic = {
      role: s?.role || null,
      phase,
      reason: message,
      hint: failureHint(message + "\n" + tail),
    };
    this.write(j, `[JSAMPP] ${message} — ${j.diagnostic.hint}`);
  }
  launch(j, p, s, args, phase, context = this.runtimeFor(p, s)) {
    const { cwd, env, rt } = context;
    this.write(
      j,
      `[${s.role}] ${phase}: npm ${args.join(" ")} (port ${s.port})`,
    );
    const win = process.platform === "win32";
    const child = spawn(
      rt ? rt.node : win ? process.env.ComSpec || "cmd.exe" : "npm",
      rt
        ? [rt.npm, ...args]
        : win
          ? ["/d", "/s", "/c", "npm.cmd " + args.join(" ")]
          : args,
      {
        cwd,
        env,
        windowsHide: true,
        detached: !win,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const item = { child, role: s.role, port: s.port, phase, script: s.script };
    j.children.set(s.role, item);
    child.stdout.on("data", (x) => this.write(j, `[${s.role}] ${x}`));
    child.stderr.on("data", (x) => this.write(j, `[${s.role}] ${x}`));
    item.done = new Promise((resolve) => {
      child.once("error", (e) => {
        item.error = e.message;
        this.write(j, `[${s.role}] ${e.message}`);
      });
      child.once("exit", (code, signal) => {
        item.exited = true;
        item.exitCode = code ?? signal;
      });
      child.once("close", (code, signal) => {
        item.exited = true;
        item.exitCode = code ?? signal;
        resolve(code ?? -1);
        if (phase === "run" && !j.cancelled)
          this.interrupt(j, phase, item.error || `${s.role} exited (${item.exitCode})`, s)
            .catch(e => this.log("error", e.message));
      });
    });
    return item;
  }
  async prepareShare(id, { trust = false } = {}) {
    if (!trust) throw Error("Confirm you trust the production scripts first.");
    if (this.maintenance || this.closing || this.storageLocks.has(id))
      throw Error("Project unavailable.");
    const job = this.jobs.get(id);
    if (this.website.has(id) || shareMode(this.get(id), job) !== "prepare")
      throw Error("Refresh the project and check its production scripts.");
    if (job?.state === "running") await this.stop(id);
    await this.start(id, { trust, production: true });
  }
  async start(id, { trust = false, production = false, approval, previous } = {}) {
    if (this.maintenance) throw Error("Maintenance in progress");
    if (this.storageLocks.has(id)) throw Error("Project cleanup in progress");
    if (this.closing) throw Error("Server stopping");
    const p = this.get(id);
    if (p.error) throw Error(p.error);
    if (!p.config.services.length) {
      if (approval) throw Error("No services configured. Check project settings.");
      return;
    }
    const current = this.jobs.get(id);
    if (
      current &&
      ((current !== previous && ["starting", "running", "stopping"].includes(current.state)) ||
        current.children.size ||
        current.cleaning)
    )
      throw Error("Project is already active");
    const key = fingerprint(p, production);
    if (approval && key !== approval)
      throw Error("Project settings or npm files changed. Review and confirm trust again.");
    if (!trust && !approval && this.approved.get(id) !== key)
      throw Error("Confirm you trust this project before running npm scripts");
    if (production) {
      if (shareMode(p) !== "prepare") throw Error("Check production scripts before starting.");
      for (const s of p.config.services) s.script = "start";
    }
    this.approved.set(id, key);
    const j = {
      id, key, production, policy: options(this.policies[this.policyKey(id)]),
      attempts: previous ? [...previous.attempts.filter(t => Date.now() - t < 600000), Date.now()] : [],
      restartCount: previous ? previous.restartCount + 1 : 0,
      overLimit: 0,
      runtimes: new Set(),
      state: "starting",
      message: "Preparing…",
      children: new Map(),
      logs: previous?.logs || [],
      cancelled: false,
      cleaning: false,
      diagnostic: null,
    };
    this.jobs.set(id, j);
    const check = () => {
      if (j.cancelled || this.closing) throw Error("Start cancelled");
    };
    j.work = (async () => {
      let service = null,
        phase = "preflight";
      try {
        for (const s of [...p.config.services].sort(
          (a, b) => Number(b.role === "backend") - Number(a.role === "backend"),
        )) {
          service = s;
          phase = "preflight";
          check();
          if (await reachable(s.port))
            throw Error(`Port ${s.port} already in use`);
          check();
          const context = this.runtimeFor(p, s),
            cwd = context.cwd;
          if (context.rt?.version) j.runtimes.add(context.rt.version);
          j.message = `Checking ${s.role} runtime…`;
          await this.checkNext(j, p, s, context);
          check();
          const missingNext =
            s.framework === "Next.js" && !nextInfo(p.dir, cwd).installed;
          if (
            s.install &&
            (!isDir(path.join(cwd, "node_modules")) || missingNext)
          ) {
            phase = "install";
            j.message = `Installing ${s.role} dependencies…`;
            check();
            const item = this.launch(
              j,
              p,
              s,
              [
                has(path.join(cwd, "package-lock.json")) ? "ci" : "install",
                "--no-audit",
                "--no-fund",
              ],
              "install",
              context,
            );
            const code = await item.done;
            check();
            j.children.delete(s.role);
            if (code !== 0)
              throw Error(
                `${s.role} npm install failed (exit ${code}); see logs`,
              );
            phase = "preflight";
            await this.checkNext(j, p, s, context);
            check();
          }
          if (s.framework === "Next.js" && !nextInfo(p.dir, cwd).installed)
            throw Error(
              `${s.role}: missing dependencies (Next.js CLI); enable dependency installation or install from a trusted lockfile`,
            );
          if (production && !previous && s.framework === "Next.js") {
            phase = "build";
            j.message = `Building ${s.role} for production…`;
            const build = this.launch(j, p, s, ["run", "build"], phase, context);
            const code = await build.done;
            check();
            j.children.delete(s.role);
            if (code !== 0)
              throw Error(build.error || `${s.role} npm run build failed (exit ${code}); see logs`);
          }
          phase = "run";
          j.message = `Starting ${s.role}…`;
          check();
          if (await reachable(s.port))
            throw Error(`Port ${s.port} already in use`);
          check();
          const args = ["run", s.script];
          if (s.framework === "Next.js" && ["dev", "start"].includes(s.script))
            args.push("--", "-H", "127.0.0.1", "-p", String(s.port));
          if (
            s.framework === "Vite" &&
            ["dev", "serve", "preview"].includes(s.script)
          )
            args.push(
              "--",
              "--host",
              "127.0.0.1",
              "--port",
              String(s.port),
              "--strictPort",
            );
          const item = this.launch(j, p, s, args, "run", context);
          const deadline = Date.now() + 90000;
          let ready = false;
          while (Date.now() < deadline) {
            check();
            if (item.exited || item.error) {
              await Promise.race([item.done, pause(500)]);
              throw Error(
                item.error ||
                `${s.role} exited (${item.exitCode ?? "unknown"})`,
              );
            }
            if (await reachable(s.port)) {
              check();
              if (!item.exited && !item.error) {
                ready = true;
                break;
              }
            }
            await pause(250);
          }
          check();
          if (!ready) throw Error(`${s.role} did not listen on ${s.port}`);
        }
        check();
        j.state = "running";
        j.message = "Ready";
        j.since = Date.now();
        this.monitor.start();
        if (previous) this.website.resume(id, j);
      } catch (e) {
        if (!j.cancelled) {
          await this.interrupt(j, phase, e.message, service);
        }
      }
    })();
  }
  async kill(item) {
    const c = item.child;
    if (!c.pid || (item.exited && process.platform === "win32")) return;
    const win = process.platform === "win32";
    if (win) {
      await new Promise((resolve) =>
        execFile(
          "taskkill",
          ["/PID", String(c.pid), "/T", "/F"],
          { windowsHide: true, timeout: 10000 },
          () => resolve(),
        ),
      );
    } else {
      try {
        process.kill(-c.pid, "SIGTERM");
      } catch { }
      await pause(600);
      try {
        process.kill(-c.pid, "SIGKILL");
      } catch { }
    }
    await Promise.race([item.done, pause(1000)]);
  }
  async stop(id, preserve = false) {
    const j = this.jobs.get(id);
    if (j && !preserve) {
      clearTimeout(j.retryTimer);
      j.retryAt = null;
    }
    if (!j?.retryAt) this.website.close(id);
    if (!j) return;
    if (j.stopping) {
      await j.stopping;
      if (!preserve && j.state !== "stopped") await this.stop(id);
      return;
    }
    j.cancelled = true;
    if (!preserve) {
      j.state = "stopping";
      j.message = "Stopping…";
    }
    j.cleaning = true;
    j.stopping = (async () => {
      try {
        await Promise.all([...j.children.values()].map((c) => this.kill(c)));
        for (const [role, item] of j.children) {
          if (item.exited || !item.child.pid) j.children.delete(role);
        }
        if (j.children.size) {
          const error = Error("Could not stop all services. Retry Stop before restarting.");
          this.failJob(j, null, "stop", error);
          j.diagnostic.hint = "Check the remaining process IDs in the project card and retry Stop.";
          if (!preserve) throw error;
          return;
        }
        if (!preserve) {
          j.state = "stopped";
          j.message = "Stopped";
          j.diagnostic = null;
        }
      } finally {
        j.cleaning = false;
        j.stopping = null;
      }
    })();
    return j.stopping;
  }
  async stopAll() {
    this.monitor.close();
    this.website.close();
    this.closing = true;
    await Promise.all([...this.jobs.keys()].map((id) => this.stop(id)));
    await Promise.allSettled([...this.jobs.values()].map((j) => j.work));
  }
  route(hostname, pathname, scheme = "http", gatewayPort = this.port) {
    const projects = this.scan();
    let p = projects.find((x) => x.host === hostname);
    let prefix = "";
    if (!p) {
      const first = pathname.split("/")[1];
      let name;
      try {
        name = decodeURIComponent(first);
      } catch {
        return null;
      }
      p = projects.find((x) => x.id === name);
      if (!p) return null;
      prefix = "/" + first;
      if (p.config.mount !== "path")
        return {
          redirect:
            `${scheme}://${p.host}:${gatewayPort}/` +
            pathname.slice(prefix.length).replace(/^\//, ""),
        };
    }
    if (p.error) return { error: p.error };
    const sub = pathname.slice(prefix.length) || "/";
    const cfg = p.config;
    const api = sub === cfg.apiPrefix || sub.startsWith(cfg.apiPrefix + "/");
    const svc =
      (api && cfg.services.find((s) => s.role === "backend")) ||
      cfg.services.find((s) => s.role === "app" || s.role === "frontend") ||
      (!cfg.publicDir && cfg.services.find((s) => s.role === "backend"));
    if (svc) {
      const j = this.jobs.get(p.id);
      if (j?.state !== "running" || !j.children.has(svc.role))
        return {
          error: "Project is not running. Open JSAMPP Portal and press Start.",
        };
      return {
        proxy: `http://127.0.0.1:${svc.port}`,
        prefix: svc.role === "backend" ? "" : cfg.keepPrefix ? "" : prefix,
        strip: svc.role === "backend" ? prefix : null,
      };
    }
    if (cfg.publicDir)
      return { staticRoot: safePath(p.dir, cfg.publicDir), sub, spa: cfg.spa };
    return { error: "No frontend configured" };
  }
}
module.exports = {
  Projects,
  safePath,
  inside,
  nextInfo,
  versionTooOld,
  failureHint,
};
