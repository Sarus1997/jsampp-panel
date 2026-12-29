"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const exe = process.argv[2];
if (!exe || !fs.existsSync(exe))
  throw Error("Usage: npm run test:packaged -- /path/to/installed/executable");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-packaged-"));
const marker = path.join(tmp, "ok");
const child = spawn(path.resolve(exe), ["--smoke-test"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    JSAMPP_PACKAGED_SMOKE: "1",
    JSAMPP_SMOKE_MARKER: marker,
  },
  windowsHide: true,
});
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
const timer = setTimeout(() => {
  child.kill();
  process.exitCode = 1;
}, 240000);
child.on("error", (e) => {
  console.error(e);
  clearTimeout(timer);
  process.exitCode = 1;
});
child.on("close", (code) => {
  clearTimeout(timer);
  const ok =
    fs.existsSync(marker) &&
    fs.readFileSync(marker, "utf8") === "JSAMPP_ELECTRON_SMOKE_OK";
  fs.rmSync(tmp, { recursive: true, force: true });
  if (code !== 0 || !ok) {
    console.error("Packaged smoke failed, exit code", code);
    process.exitCode = 1;
  }
});
