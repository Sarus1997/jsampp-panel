"use strict";
// Bootstrapper pins the exact full installer bytes. No arbitrary remote scripts or latest URL.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const hashFile = (f) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const s = fs.createReadStream(f);
    s.on("data", (c) => h.update(c));
    s.on("error", reject);
    s.on("end", () => resolve(h.digest("hex")));
  });
function source({ repo, version, filename, sha }) {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !/^JSAMPP-Offline-\d+\.\d+\.\d+-x64\.exe$/.test(filename) ||
    !/^[a-f0-9]{64}$/.test(sha)
  )
    throw Error("Invalid online installer metadata");
  const url = `https://github.com/${repo}/releases/download/v${version}/${filename}`;
  return `$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n$dir = Join-Path ([System.IO.Path]::GetTempPath()) ('JSAMPP-' + [Guid]::NewGuid().ToString('N'))\n$code = 1\ntry {\n  New-Item -ItemType Directory -Path $dir | Out-Null\n  $file = Join-Path $dir '${filename}'\n  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12\n  Write-Host 'Downloading verified JSAMPP ${version} package...'\n  Invoke-WebRequest -UseBasicParsing -Uri '${url}' -OutFile $file -TimeoutSec 1800\n  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne '${sha}') { throw 'SHA-256 mismatch: installation cancelled.' }\n  Write-Host 'Checksum verified. Opening installer...'\n  $p = Start-Process -FilePath $file -Wait -PassThru\n  $code = $p.ExitCode\n} catch { Write-Host $_.Exception.Message; $code = 1 } finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }\nexit $code\n`;
}
async function buildOnline({ repo, version, dist = require("../package.json").build.directories.output }) {
  const filename = `JSAMPP-Offline-${version}-x64.exe`,
    full = path.resolve(dist, filename);
  if (!fs.existsSync(full)) throw Error("Offline installer not found: " + full);
  const sha = await hashFile(full);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsampp-online-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "download.ps1"),
      source({ repo, version, filename, sha }),
    );
    const out = path.resolve(dist, `JSAMPP-Online-${version}-x64.exe`);
    const nsis = `Unicode true\nName "JSAMPP Workspace Online Installer"\nOutFile "${out}"\nRequestExecutionLevel user\nShowInstDetails show\nPage instfiles\nSection\n  InitPluginsDir\n  SetOutPath "$PLUGINSDIR"\n  File "download.ps1"\n  DetailPrint "Downloading and verifying JSAMPP ${version}. The full installer opens when ready."\n  ExecWait '\"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"$PLUGINSDIR\\download.ps1\"' $0\n  StrCmp $0 0 done\n  MessageBox MB_OK|MB_ICONSTOP "Download or installation failed. Use the offline installer from GitHub Releases."\n  SetErrorLevel 1\n  Quit\n  done:\nSectionEnd\n`;
    fs.writeFileSync(path.join(tmp, "online.nsi"), nsis);
    const candidates = [
      process.env.JSAMPP_MAKENSIS,
      process.env["ProgramFiles(x86)"] &&
      path.join(process.env["ProgramFiles(x86)"], "NSIS", "makensis.exe"),
      process.env.ProgramFiles &&
      path.join(process.env.ProgramFiles, "NSIS", "makensis.exe"),
    ].filter(Boolean);
    const exe = candidates.find((f) => fs.existsSync(f)) || "makensis";
    const result = spawnSync(exe, ["/V2", "online.nsi"], {
      cwd: tmp,
      stdio: "inherit",
    });
    if (result.error || result.status !== 0)
      throw result.error || Error("NSIS compiler failed");
    if (!fs.existsSync(out)) throw Error("Online installer missing");
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
module.exports = { source, buildOnline, hashFile };
