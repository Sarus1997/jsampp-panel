"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

// Never search the project, current directory, or an npm-supplied PATH.
function findCloudflared() {
  const locations = process.platform === "win32"
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
        .filter(Boolean).map(root => path.join(root, "cloudflared", "cloudflared.exe"))
    : ["/usr/local/bin/cloudflared", "/opt/homebrew/bin/cloudflared", "/usr/bin/cloudflared"];
  return locations.find(file => {
    try { return path.isAbsolute(file) && fs.statSync(file).isFile(); }
    catch { return false; }
  });
}

function launch(port) {
  const executable = findCloudflared();
  if (!executable) throw Error("missing");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-quick-"));
  const config = path.join(dir, "config.yml");
  const clean = () => {
    try { fs.unlinkSync(config); } catch {}
    try { fs.rmdirSync(dir); } catch {}
  };
  try {
    // Avoid inheriting a named tunnel, ingress rules or account tokens.
    fs.writeFileSync(config, "{}\n", { flag: "wx", mode: 0o600 });
    const env = { HOME: dir, USERPROFILE: dir };
    for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG"])
      if (process.env[key]) env[key] = process.env[key];
    const child = spawn(executable, [
      "tunnel", "--config", config, "--no-autoupdate", "--metrics", "127.0.0.1:0",
      "--url", "http://127.0.0.1:" + port,
    ], { cwd: dir, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.once("close", clean);
    return child;
  } catch (e) { clean(); throw e; }
}

class QuickTunnel {
  constructor(start = launch, timeout = 60000) {
    this.start = start;
    this.timeout = timeout;
    this.state = "off";
  }
  status() {
    return { state: this.state, url: this.state === "ready" ? this.url : null, error: this.error || null };
  }
  open(server) {
    if (this.session) throw Error("Internet link already active");
    const session = { server };
    this.session = session;
    this.state = "starting";
    this.error = null;
    const fail = code => {
      if (this.session === session) this.close(code);
    };
    session.timer = setTimeout(() => fail("timeout"), this.timeout);
    session.timer.unref();
    server.on("error", () => fail("listen"));
    server.listen({host: "127.0.0.1", port: 0, exclusive: true}, () => {
      if (this.session !== session) return server.close();
      let child;
      try { child = session.child = this.start(server.address().port); }
      catch (e) { return fail(e.message === "missing" ? "missing" : "launch"); }
      session.onExit = () => { if (child.exitCode === null) child.kill("SIGKILL"); };
      process.once("exit", session.onExit);
      child.once("error", e => fail(e.code === "ENOENT" ? "missing" : "launch"));
      child.once("exit", () => fail("disconnected"));
      child.once("close", () => fail("disconnected"));
      for (const stream of [child.stdout, child.stderr]) {
        let tail = "";
        stream.setEncoding("utf8");
        stream.on("data", chunk => {
          if (this.session !== session || this.state !== "starting") return;
          const lines = (tail + chunk).split(/[\r\n]+/);
          tail = lines.pop().slice(-4096);
          for (const line of lines) {
            const found = line.match(/(?:^|[\s|"])https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com(?=\/?(?:$|[\s|"]))/i);
            if (found) session.url = found[0].replace(/^[\s|"]/, "").toLowerCase();
            if (/Registered tunnel connection|Connection .* registered/i.test(line)) session.connected = true;
          }
          if (session.url && session.connected) {
            clearTimeout(session.timer);
            this.url = session.url;
            this.state = "ready";
          }
        });
      }
    });
  }
  close(error = null) {
    const active = this.session;
    this.session = null;
    this.url = null;
    this.error = error;
    this.state = error ? "error" : "off";
    if (!active) return;
    clearTimeout(active.timer);
    if (active.onExit) process.removeListener("exit", active.onExit);
    const { server, child } = active;
    if (server.listening) server.close();
    server.closeAllConnections();
    if (child && child.exitCode === null && !child.killed) child.kill("SIGKILL");
  }
}
module.exports = { QuickTunnel, findCloudflared };
