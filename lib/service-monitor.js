"use strict";
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const run = promisify(require("node:child_process").execFile);

// One snapshot for all projects. npm/cmd wrappers and descendants count together.
async function snapshot() {
  const opts = { timeout: 10000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
  const win = process.platform === "win32";
  const result = win
    ? await run(path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
        ["-NonInteractive", "-NoProfile", "-Command",
          "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId,$_.ParentProcessId,$_.WorkingSetSize,($_.KernelModeTime + $_.UserModeTime) }"], opts)
    : await run("/bin/ps", ["-axo", "pid=,ppid=,rss=,time="], { ...opts, env: { ...process.env, LC_ALL: "C" } });
  const rows = [];
  for (const line of result.stdout.trim().split(/\r?\n/)) {
    const [pid, parent, rss, time] = line.trim().split(/\s+/);
    if (!Number(pid) || !time) continue;
    const parts = time.split("-");
    const seconds = parts.pop().split(":").reduce((sum, n) => sum * 60 + Number(n), 0);
    const cpu = win ? Number(time) / 10000 : (seconds + Number(parts[0] || 0) * 86400) * 1000;
    rows.push({ pid: +pid, parent: +parent, bytes: Number(rss) * (win ? 1 : 1024), cpu });
  }
  return rows;
}

function usage(rows, roots, previous, now = Date.now(), cores = os.cpus().length) {
  const children = new Map(), byId = new Map(), times = new Map();
  for (const row of rows) {
    byId.set(row.pid, row);
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent).push(row.pid);
  }
  if (!roots.length || roots.some(pid => !byId.has(pid))) return null;
  let bytes = 0, cpu = 0;
  const queue = [...roots];
  while (queue.length) {
    const pid = queue.pop(), row = byId.get(pid);
    if (times.has(pid)) continue;
    bytes += row.bytes;
    times.set(pid, row.cpu);
    cpu += Math.max(0, row.cpu - (previous?.times.get(pid) ?? row.cpu));
    queue.push(...(children.get(pid) || []));
  }
  const elapsed = now - previous?.at;
  return {
    at: now, times, bytes,
    cpu: elapsed > 0 ? Math.min(100, Math.round(cpu * 1000 / elapsed / Math.max(cores, 1)) / 10) : null,
  };
}

// Probe only the supervised loopback port. Never follow redirects or send cookies.
function probe(port, route, timeout = 5000) {
  return new Promise(resolve => {
    const request = http.request({
      hostname: "127.0.0.1", port, path: route || "/", method: route ? "GET" : "HEAD",
      agent: false, headers: { "User-Agent": "JSAMPP-Health" },
    });
    const finish = result => {
      clearTimeout(timer);
      request.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, status: "timeout" }), timeout);
    request.once("error", e => finish({ ok: false, status: e.code || "error" }));
    request.once("response", res => finish({
      ok: res.statusCode >= 200 && res.statusCode < (route ? 400 : 500),
      status: res.statusCode,
    }));
    request.end();
  });
}

function options(input = {}) {
  const memoryMB = input.memoryMB ?? 0, route = input.route ?? "", startup = input.startup ?? "off";
  if (!Number.isInteger(memoryMB) || memoryMB < 0 || memoryMB > 1048576)
    throw Error("Invalid RAM limit (0–1048576 MB)");
  if (typeof route !== "string" || route.length > 256 || (route && !/^\/(?!\/)[a-zA-Z0-9/_~.-]*$/.test(route)))
    throw Error("Use a local HTTP path such as /health");
  if (!["off", "normal", "production"].includes(startup)) throw Error("Invalid startup mode");
  return { memoryMB, route, startup, restart: input.restart === true, health: input.health !== false };
}

class ServiceMonitor {
  constructor(projects) {
    this.projects = projects;
    this.snapshot = snapshot;
    this.probe = probe;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(e => this.projects.log("warn", e.message)), 15000);
    this.timer.unref();
  }
  close() {
    clearInterval(this.timer);
    this.timer = null;
  }
  async tick(now = Date.now()) {
    const p = this.projects;
    if (this.busy || p.closing || p.maintenance) return;
    const jobs = [...p.jobs.values()].filter(j => j.state === "running");
    if (!jobs.length) return;
    this.busy = true;
    try {
      const resources = this.snapshot().catch(() => []);
      await Promise.all(jobs.map(async j => {
        const policy = j.policy;
        const active = () => j.state === "running" && !j.cancelled && !p.closing &&
          !p.maintenance && policy === j.policy && p.jobs.get(j.id) === j;
        const services = [...j.children.values()];
        const check = policy.health && now - (j.checkedAt || j.since) >= 30000;
        const checks = check ? await Promise.all(services.map(async s => ({
          role: s.role, ...await this.probe(s.port, policy.route),
        }))) : null;
        const rows = await resources;
        if (!active()) return;
        j.usage = usage(rows, services.map(s => s.child.pid), j.usage, now);
        j.sampled = true;
        if (policy.memoryMB && j.usage?.bytes > policy.memoryMB * 1048576) {
          if (++j.overLimit >= 2)
            return p.interrupt(j, "memory", "RAM exceeded " + policy.memoryMB + " MB twice");
        } else j.overLimit = 0;
        if (!checks) return;
        j.checkedAt = now;
        const failed = checks.filter(x => !x.ok);
        j.health = { at: now, checks, failures: failed.length ? (j.health?.failures || 0) + 1 : 0 };
        if (failed.length) {
          const reason = failed.map(x => x.role + " HTTP " + x.status).join(", ");
          p.write(j, "[health] " + reason);
          if (j.health.failures >= 3 && policy.restart)
            return p.interrupt(j, "health", reason);
        }
      }));
    } finally { this.busy = false; }
  }
}
module.exports = { ServiceMonitor, usage, snapshot, probe, options };
