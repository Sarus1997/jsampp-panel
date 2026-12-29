"use strict";
const fs = require("node:fs");
const path = require("node:path");
const out = "release-assets";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
function collect(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!/unpacked|\.app$/.test(ent.name)) collect(f);
      continue;
    }
    if (!/^(JSAMPP[- ].*\.(exe|dmg|AppImage|7z)|.*\.nsis\.7z)$/i.test(ent.name))
      continue;
    const dest = path.join(out, ent.name);
    if (fs.existsSync(dest))
      throw Error("Duplicate release asset: " + ent.name);
    fs.copyFileSync(f, dest);
  }
}
collect(require("../package.json").build.directories.output);
const names = fs.readdirSync(out);
if (
  process.platform === "win32" &&
  (!names.some((n) => n.startsWith("JSAMPP-Offline-") && n.endsWith(".exe")) ||
    !names.some((n) => n.startsWith("JSAMPP-Online-") && n.endsWith(".exe")))
)
  throw Error("Missing offline/online installer");
if (process.platform === "darwin" && !names.some((n) => n.endsWith(".dmg")))
  throw Error("DMG missing");
console.log(names);
