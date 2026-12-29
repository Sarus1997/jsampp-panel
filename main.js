const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  nativeImage,
  nativeTheme,
  session,
} = require("electron");

// รับคำสั่ง IPC เฉพาะจากหน้าของโปรแกรมเองเท่านั้น (กันหน้าอื่น/ iframe แอบเรียกคำสั่งที่แตะไฟล์และเซิร์ฟเวอร์)
const _handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, fn) =>
  _handle(channel, (e, ...args) => {
    const url = e.senderFrame?.url || "";
    if (
      url !==
      require("url").pathToFileURL(
        path.join(__dirname, "renderer", "index.html"),
      ).href ||
      e.senderFrame !== e.sender.mainFrame
    )
      throw new Error("คำขอถูกปฏิเสธ");
    return fn(e, ...args);
  });
const path = require("path");
const fs = require("fs");
const smokeMode =
  process.argv.includes("--smoke-test") &&
  (!app.isPackaged || process.env.JSAMPP_PACKAGED_SMOKE === "1");
const smokeRoot = smokeMode
  ? fs.mkdtempSync(path.join(require("os").tmpdir(), "jsampp-electron-"))
  : null;
if (smokeRoot) {
  const u = path.join(smokeRoot, "user");
  fs.mkdirSync(u);
  app.setPath("userData", u);
}
const { createJsServer } = require("./server-core");
const { findCgi } = require("./lib/php");
let phpServer = null, phpSince = null, phpTransition = null;
const { Projects } = require("./lib/projects");
const { PanelServices } = require("./lib/panel-services");
const { ProjectStorage } = require("./lib/project-storage");
const storage = new ProjectStorage();
let cleaningStorage = false;
const { createControlServer } = require("./lib/control-server");
const {
  Installer,
  supported,
  seriesOf,
  cmp,
  VERSION_RE,
} = require("./lib/installer");
const { findMariadb, writeManifest } = require("./lib/runtime");
const {
  isDefaultPassword,
  handleAdmin,
  clearSessions,
} = require("./lib/admin-api");
const { MariaDb } = require("./lib/mariadb");
const { NodeRuntimes } = require("./lib/node-runtimes");
const { BackupScheduler } = require("./lib/backup-scheduler");
const { LocalHttps } = require("./lib/local-https");
const { Plugins } = require("./lib/plugins");
const { provisionProjectDb } = require("./lib/project-db");
const {
  prepareLayout,
  initialDataRoot,
  assertWebRoot,
  atomicJson,
} = require("./lib/install-layout");
const { releaseStatus } = require("./lib/release-status");

const { findApache, apacheProxy } = require("./lib/apache");
let controlStart = null, nodeOnly = false;
let win = null;
let server = null,
  control = null,
  projects = null,
  webTransition = null;
let installing = false;
let quitting = false;
let maria = null,
  runtimes = null,
  backup = null,
  localHttps = null;
let webSince = null;
let panelServices;
let updateInfo = null; // { version, series } เมื่อมีเวอร์ชันใหม่ในซีรีส์เดียวกับที่ใช้อยู่

const settings = {
  port: 8080,
  phpPort: 8082,
  phpEngine: "cgi",
  adminPort: 8081,
  root: null,
  dataRoot: null,
  mariadbPort: 3306,
  mariadbPassword: null,
  mariadbBasedir: null,
  ui: null,
  autoCheckUpdates: true,
  lastUpdateCheck: 0,
  memoryProfile: "auto",
};
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
// settings.json เก็บรหัสผ่าน root ของ MariaDB: ให้อ่านได้เฉพาะเจ้าของไฟล์ (macOS/Linux; บน Windows ใช้สิทธิ์ของโฟลเดอร์ผู้ใช้)
const saveSettings = () => {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  atomicJson(settingsFile(), settings);
  try {
    fs.chmodSync(settingsFile(), 0o600);
  } catch { }
};
const userRuntime = () => path.join(app.getPath("userData"), "runtime");
// หา MariaDB ที่ใช้งานอยู่: ที่ติดตั้ง/อัปเดตจากในโปรแกรม (สำคัญสุด) -> ที่แพ็กมากับโปรแกรม -> ที่ npm run setup
const runtimeDirs = () => [
  userRuntime(),
  path.join(process.resourcesPath || "", "runtime"),
  path.join(__dirname, "runtime"),
];
const resolveBase = () => findMariadb(runtimeDirs());

// Keep legacy Documents/JSAdmin and all explicit paths; never move user data implicitly.
const defaultDataRoot = () =>
  smokeRoot
    ? path.join(smokeRoot, "data")
    : app.isPackaged
      ? path.join(app.getPath("documents"), "JSAdmin")
      : __dirname;
const installedRoot = () =>
  app.isPackaged
    ? process.platform === "darwin"
      ? path.resolve(process.resourcesPath, "..", "..")
      : path.dirname(app.getPath("exe"))
    : null;
function loadSettings() {
  try {
    Object.assign(
      settings,
      JSON.parse(fs.readFileSync(settingsFile(), "utf8")),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  prepareLayout(settings, {
    defaultRoot: app.isPackaged && process.platform === "win32" &&
      !smokeRoot && !settings.dataRoot && !fs.existsSync(settingsFile())
      ? initialDataRoot(app.getPath("userData"), defaultDataRoot())
      : defaultDataRoot(),
    installRoot: installedRoot(),
    samples: path.join(__dirname, "sample-htdocs"),
    privateRoots: [app.getPath("userData")],
  });
  saveSettings();
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
function log(level, msg) {
  panelServices?.log(level, msg);
  send("log", {
    time: new Date().toLocaleTimeString("th-TH", { hour12: false }),
    level,
    msg,
  });
}

function state() {
  const sup = supported();
  return {
    appVersion: app.getVersion(),
    php: {
      apache: !!findApache(), engine: settings.phpEngine,
      running: !!phpServer, port: settings.phpPort, since: phpSince,
      transition: phpTransition, installed: !!findCgi(),
    },
    web: {
      nodeOnly: !!server && nodeOnly, adminRunning: !!control,
      running: !!server,
      transition: webTransition,
      port: settings.port,
      root: settings.root,
      since: webSince,
      adminPort: settings.adminPort,
    },
    mariadb: {
      installed: maria.installed(),
      running: maria.running,
      starting: maria.starting,
      port: maria.port,
      supported: sup.mariadb,
      version: maria.version(),
      since: maria.since,
    },
    installing,
    update: updateInfo,
    nodeUpdate: runtimes?.currentUpdate() || null,
  };
}
function pushStatus() {
  panelServices?.power(!quitting && (!!server || !!phpServer || maria?.running || maria?.starting));
  send("status", state());
}
const fail = (e) => {
  log("error", e.message);
  return { ok: false, error: e.message };
};

/* ---------- เว็บเซิร์ฟเวอร์ JS ---------- */
async function ensureControl() {
  if (control) return control;
  if (!controlStart) {
    const instance = createControlServer({
      port: settings.adminPort, maria, adminDir: path.join(__dirname, "admin"),
      ui: () => settings.ui, log, handleAdmin,
    });
    controlStart = instance.start().then(() => control = instance)
      .finally(() => { controlStart = null; });
  }
  return controlStart;
}

async function closeIdleControl() {
  if (!control || server || phpServer || maria.running || maria.starting ||
      webTransition === "starting" || phpTransition === "starting") return;
  const old = control;
  control = null;
  clearSessions();
  await old.stop();
}

async function startServer(port, onlyNode = false) {
  if (quitting || maintaining) return { ok: false, error: "Maintenance in progress" };
  if (cleaningStorage)
    return { ok: false, error: "Project cleanup in progress" };
  if (webTransition) return { ok: false, error: "Server is busy" };
  if (server) return { ok: true };
  port = Number(port);
  const adminPort = Number(settings.adminPort);
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isInteger(adminPort) ||
    adminPort < 1024 ||
    adminPort > 65535 ||
    port === adminPort || (phpServer && port === settings.phpPort)
  )
    return fail(new Error("Invalid or conflicting web/admin ports"));
  webTransition = "starting";
  let p, c, s;
  try {
    pushStatus();
    p = new Projects({
      root: settings.root, port, log, runtimes,
      policies: settings.projectServices ||= {}, savePolicies: saveSettings,
      activity: (id, line) => panelServices.log(id, line),
    });
    const plugins = new Plugins(
      path.join(app.getPath("userData"), "plugins"),
      settings.root,
    );
    let h;
    h = new LocalHttps({
      root: path.join(app.getPath("userData"), "local-ca"),
      projects: p,
      settings,
      save: saveSettings,
      createServer: (httpsPort, tlsOptions) =>
        createJsServer({
          root: settings.root,
          port: httpsPort,
          log,
          mariadb: maria.userApi(),
          adminUrl: c.adminUrl,
          projects: p,
          nodeOnly: onlyNode, tlsOptions,
        }),
    });
    c = await ensureControl();
    c.setPortal(p, {
        manageNode,
        runtimes,
        backup,
        https: h,
        plugins,
        provision: (id, role) => provisionProjectDb(p, maria, id, role),
    });
    s = createJsServer({
      nodeOnly: onlyNode,
      root: settings.root,
      port,
      log,
      mariadb: maria.userApi(),
      adminUrl: c.adminUrl,
      projects: p,
    });
    nodeOnly = onlyNode;
    await s.start();
    projects = p;
    control = c;
    server = s;
    localHttps = h;
    if (settings.httpsEnabled)
      try {
        await h.enable();
      } catch (e) {
        log("warn", "HTTPS: " + e.message);
      }
    webSince = Date.now();
    settings.port = port;
    saveSettings();
    if (!quitting) await p.startSelected();
    log("info", `Web: http://localhost:${port} · DB Studio: ${c.adminUrl}`);
    return { ok: true };
  } catch (e) {
    await Promise.allSettled([
      s?.stop(),
      c?.setPortal(null),
      p?.stopAll(),
      localHttps?.close(),
    ]);
    server = projects = localHttps = webSince = null;
    return fail(e);
  } finally {
    webTransition = null;
    await closeIdleControl();
    pushStatus();
  }
}
async function stopServer() {
  if (webTransition === "stopping")
    return { ok: false, error: "Server is stopping" };
  if (webTransition === "starting")
    return { ok: false, error: "Server is starting" };
  if (!server) return { ok: true };
  webTransition = "stopping";
  try {
    pushStatus();
    await Promise.allSettled([
      server.stop(),
      control?.setPortal(null),
      projects?.stopAll(),
      localHttps?.close(),
    ]);
    server = null;
    projects = null;
    localHttps = null;
    webSince = null;
    log("info", "หยุดเว็บและ Node services แล้ว");
    return { ok: true };
  } finally {
    webTransition = null;
    await closeIdleControl();
    pushStatus();
  }
}

async function startPhp(value, engine = settings.phpEngine) {
  if (phpTransition || maintaining || cleaningStorage || quitting) return { ok: false, error: "Server is busy" };
  if (phpServer) return { ok: true };
  const port = Number(value);
  if (!findCgi()) return fail(Error("PHP CGI unavailable"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      [settings.port, settings.adminPort, maria.port].map(Number).includes(port))
    return fail(Error("Select a different PHP port (1024–65535)"));
  phpTransition = "starting";
  const previousPort = settings.phpPort, previousEngine = settings.phpEngine;
  let candidate;
  try {
    pushStatus();
    const admin = await ensureControl();
    candidate = createJsServer({ root: settings.root, port, phpOnly: true,
      adminUrl: admin.adminUrl, listenPort: engine === "apache" ? 0 : port,
      log: (level, message) => log(level, "PHP · " + message) });
    if (engine === "apache") candidate = apacheProxy(candidate, port, message => {
      if (phpServer !== candidate) return;
      phpServer = phpSince = null;
      log("error", message);
      closeIdleControl().then(pushStatus);
    });
    await candidate.start();
    settings.phpEngine = engine === "apache" ? "apache" : "cgi";
    settings.phpPort = port;
    saveSettings();
    phpServer = candidate;
    phpSince = Date.now();
    log("info", "PHP: http://localhost:" + port + "/");
    return { ok: true };
  } catch (e) {
    settings.phpEngine = previousEngine;
    settings.phpPort = previousPort;
    await candidate?.stop();
    phpServer = phpSince = null;
    return fail(e);
  } finally {
    phpTransition = null;
    await closeIdleControl();
    pushStatus();
  }
}
async function stopPhp() {
  if (phpTransition) return { ok: false, error: "PHP server is busy" };
  if (!phpServer) return { ok: true };
  phpTransition = "stopping";
  try {
    pushStatus();
    await phpServer.stop();
    phpServer = phpSince = null;
    log("info", "หยุด PHP Server แล้ว");
    return { ok: true };
  } finally {
    phpTransition = null;
    await closeIdleControl();
    pushStatus();
  }
}

/* ---------- IPC ---------- */
ipcMain.handle("php:start", (_e, port, engine) => startPhp(port, engine));
ipcMain.handle("php:stop", () => stopPhp());
ipcMain.handle("php:open", () => {
  if (phpServer) return shell.openExternal("http://localhost:" + settings.phpPort + "/");
});
ipcMain.handle("state:get", () => state());
ipcMain.handle("services:get", () => panelServices.status());
ipcMain.handle("services:set", (_e, key, value) => {
  if (smokeMode && key === "login") throw Error("Login changes disabled during tests");
  panelServices.set(key, value);
  pushStatus();
  return panelServices.status();
});
ipcMain.handle("services:logs", () => {
  panelServices.activity.flush();
  fs.mkdirSync(panelServices.activity.dir, { recursive: true, mode: 0o700 });
  return shell.openPath(panelServices.activity.dir);
});
function storageProjects() {
  if (webTransition || cleaningStorage) throw Error("Workspace busy");
  assertWebRoot(settings.root, settings.dataRoot, installedRoot(), [
    app.getPath("userData"),
  ]);
  return projects || new Projects({ root: settings.root, port: settings.port });
}
ipcMain.handle("storage:scan", () => storage.scan(storageProjects()));
ipcMain.handle("storage:clean", async (_event, keys) => {
  if (maintaining) throw Error("Maintenance in progress");
  const current = storageProjects();
  cleaningStorage = true;
  try {
    return await storage.clean(current, keys);
  } finally {
    cleaningStorage = false;
  }
});
ipcMain.handle("release:check", async () => {
  try {
    return await releaseStatus(
      app.getVersion(),
      require("./release-info.json"),
    );
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle("release:open", async () => {
  const info = require("./release-info.json");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(info.repository || ""))
    return { ok: false };
  await shell.openExternal(
    "https://github.com/" + info.repository + "/releases",
  );
  return { ok: true };
});
ipcMain.handle("data:open", () => shell.openPath(settings.dataRoot));
ipcMain.handle("server:start", (_e, port, mode) => startServer(port, mode === "node"));
ipcMain.handle("server:stop", () => stopServer());
ipcMain.handle("portal:open", async () => {
  if (!server) {
    const r = await startServer(settings.port);
    if (!r.ok) return r;
  }
  await shell.openExternal(control.url);
  return { ok: true };
});
ipcMain.handle("admin:port", (_e, value) => {
  const n = Number(value);
  if (
    control || controlStart || phpTransition || server ||
    webTransition ||
    !Number.isInteger(n) ||
    n < 1024 ||
    n > 65535 ||
    n === Number(maria.port) || n === settings.port || (phpServer && n === settings.phpPort)
  )
    return {
      ok: false,
      error: "Stop web server and select a different port (1024–65535)",
    };
  settings.adminPort = n;
  saveSettings();
  pushStatus();
  return { ok: true };
});
ipcMain.handle("root:choose", async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "createDirectory"],
    defaultPath: settings.root,
  });
  if (r.canceled || !r.filePaths[0]) return state();
  if (maintaining || webTransition || phpTransition || cleaningStorage) return state();
  try {
    assertWebRoot(r.filePaths[0], settings.dataRoot, installedRoot(), [
      app.getPath("userData"),
    ]);
  } catch (e) {
    log("error", e.message);
    return state();
  }
  const was = !!server;
  const hadPhp = !!phpServer;
  if (hadPhp) await stopPhp();
  if (was) await stopServer();
  settings.root = r.filePaths[0];
  saveSettings();
  log("info", `เปลี่ยนโฟลเดอร์เว็บเป็น ${settings.root}`);
  if (was) await startServer(settings.port, nodeOnly);
  if (hadPhp) await startPhp(settings.phpPort);
  pushStatus();
  return state();
});
ipcMain.handle("open:browser", () =>
  shell.openExternal(`http://localhost:${settings.port}`),
);
ipcMain.handle("open:folder", () => shell.openPath(settings.root));

ipcMain.handle("install:run", async () => {
  if (installing || maintaining) return { ok: false, error: "กำลังติดตั้งอยู่แล้ว" };
  if (maria.initialized()) {
    try {
      const version = maria.readState()?.version || await newInstaller().pickDefaultVersion();
      return await updateMariaDb({ version });
    } catch (e) { return fail(e); }
  }
  installing = true;
  pushStatus();
  const inst = new Installer({
    dir: userRuntime(),
    log,
    onProgress: (pct, text) => send("install", { pct, text }),
  });
  try {
    await inst.installAll();
    return { ok: true };
  } catch (e) {
    return fail(e);
  } finally {
    installing = false;
    pushStatus();
  }
});

/* ---------- ส่วนประกอบ & อัปเดตเซิร์ฟเวอร์ ---------- */
const newInstaller = () =>
  new Installer({
    dir: userRuntime(),
    log,
    onProgress: (pct, text) => send("install", { pct, text }),
  });

function compList() {
  const act = maria.active();
  const list = newInstaller()
    .listInstalled()
    .map((e) => ({
      version: e.version,
      active: act?.version === e.version,
      removable: act?.version !== e.version,
    }));
  const bundled = findMariadb(runtimeDirs().slice(1));
  for (const entry of [act, bundled]) {
    if (entry?.version && !list.some((x) => x.version === entry.version))
      list.push({
        version: entry.version,
        active: act?.version === entry.version,
        removable: false,
        external: true,
      });
  }
  list.sort((a, b) => cmp(b.version, a.version));
  return {
    supported: supported().mariadb,
    custom: !!act?.custom,
    active: act?.version || null,
    installed: list,
    dataVersion: maria.readState()?.version || null,
    running: maria.running,
    update: updateInfo,
    autoCheck: settings.autoCheckUpdates !== false,
    backupsDir: maria.backupsDir,
    snapshots: recovery.snapshots(maria),
  };
}

// ตรวจหาเวอร์ชันใหม่จาก archive.mariadb.org (ไม่ดาวน์โหลดอะไร แค่ดูรายการ)
async function checkUpdates(force = false) {
  const remote = await newInstaller().fetchRemote({ force });
  const act = maria.active();
  updateInfo = null;
  if (act?.version && !act.custom) {
    const s = remote.find((x) => x.series === seriesOf(act.version));
    if (s && cmp(s.latest, act.version) > 0)
      updateInfo = { version: s.latest, series: s.series };
  }
  settings.lastUpdateCheck = Date.now();
  saveSettings();
  pushStatus();
  return remote;
}

const recovery = require("./lib/db-recovery");
const { checkNode: checkEngines, duringMaintenance } = require("./lib/maintenance");
let maintaining = false;
async function maintenance(task) {
  if (maintaining || installing || cleaningStorage || webTransition || quitting)
    throw Error("Another operation is in progress.");
  maintaining = true;
  try {
    return await duringMaintenance(projects, task);
  } finally {
    maintaining = false;
  }
}

async function manageNode(action, version) {
  return maintenance(async () => {
    await checkEngines(projects || storageProjects(), runtimes, action, version);
    await runtimes.manage(action, version);
  });
}

async function checkDatabaseRuntime(version, needsUpgrade) {
  const downloaded = newInstaller().listInstalled().find(e => e.version === version);
  const bundled = findMariadb(runtimeDirs().slice(1));
  const base = downloaded ? path.join(userRuntime(), downloaded.dir) :
    bundled?.version === version ? bundled.base : null;
  if (!base) throw Error("MariaDB runtime not found: " + version);
  await maria.verifyRuntime(base, version, needsUpgrade);
}

function activateDatabase(version) {
  const installer = newInstaller();
  if (installer.listInstalled().some(e => e.version === version)) installer.activate(version);
  else if (findMariadb(runtimeDirs().slice(1))?.version === version)
    writeManifest(userRuntime(), { mariadb: null });
  else throw Error("MariaDB " + version + " is not installed.");
  if (maria.version() !== version || !maria.installed()) throw Error("MariaDB runtime unavailable: " + version);
}

async function updateMariaDb({ version, repair = false, restoreId } = {}) {
  try {
    if (maria.starting || backup?.active || maria.active()?.custom)
      throw Error("MariaDB is busy or uses a custom installation.");
    if (restoreId !== undefined) {
      const meta = recovery.manifest(maria, restoreId);
      version = meta.version;
      if (!compList().installed.some(e => e.version === version))
        throw Error("Install MariaDB " + version + " before restoring.");
    }
    if (typeof version !== "string" || !VERSION_RE.test(version)) throw Error("Invalid MariaDB version");
    const dataVersion = maria.readState()?.version || (maria.initialized() ? maria.version() : null);
    if (!repair && !restoreId && dataVersion && cmp(dataVersion, version) > 0)
      throw Error("Use a matching backup to restore an older MariaDB version.");
    if (repair && maria.running && version === maria.version()) throw Error("Stop MariaDB before repairing it.");
    return await maintenance(async () => {
      installing = true;
      maria.maintenance = true;
      const active = maria.version();
      const running = maria.running;
      let saved, switched = false;
      const progress = (pct, text) => send("install", { pct, text });
      try {
        pushStatus();
        const inst = newInstaller();
        if (repair && active !== version) {
          await inst.install(version, 0, 100, { force: true });
          return { ok: true };
        }
        if (!repair && !restoreId && !compList().installed.some(e => e.version === version))
          await inst.install(version, 0, 75);
        if (!repair) await checkDatabaseRuntime(version, !!(!restoreId && dataVersion && dataVersion !== version));
        if (backup?.active) throw Error("Database backup in progress");
        if (running) {
          progress(76, "Stopping MariaDB…");
          await maria.stop({ gracefulOnly: true });
        }
        if (maria.proc) throw Error("MariaDB is not stopped.");
        if (restoreId) {
          progress(82, "Verifying and restoring MariaDB…");
          await recovery.restore(maria, restoreId, activateDatabase, { restart: running });
          clearSessions();
        } else {
          progress(80, "Copying and verifying MariaDB data…");
          saved = await recovery.snapshot(maria, "before-" + version);
          if (saved) log("info", "MariaDB snapshot: " + saved.id);
          if (repair) await inst.install(version, 84, 94, { force: true });
          switched = true;
          activateDatabase(version);
          if (saved && saved.version !== version && !maria.bins().upgrade)
            throw Error("mariadb-upgrade is missing");
          if (saved && !maria.readState()?.version) maria.writeState({ version: saved.version });
        }
        if (running && !restoreId) {
          progress(95, "Starting MariaDB…");
          await maria.start();
        }
        updateInfo = null;
        log("info", "MariaDB " + version + (restoreId ? " restored" : " selected"));
        return { ok: true };
      } catch (error) {
        try {
          if (maria.proc && !maria.running) await maria.waitExit(maria.proc, 10000);
          if (switched && !maria.proc) {
            if (saved) await recovery.restore(maria, saved.id, activateDatabase, { recovery: true });
            else if (active) activateDatabase(active);
          }
          if (running && !maria.proc) await maria.start();
        } catch (rollback) {
          projects?.website.close();
          throw Error(error.message + " / Recovery failed: " + rollback.message);
        }
        if (running && !maria.running) projects?.website.close();
        throw error;
      } finally {
        installing = false;
        maria.maintenance = false;
        pushStatus();
      }
    });
  } catch (e) { return fail(e); }
}

/* ตรวจความปลอดภัยเบื้องต้น (แสดงในหน้าตั้งค่า) */
ipcMain.handle("security:check", () => {
  let bindOk = false;
  try {
    bindOk = /^bind-address\s*=\s*127\.0\.0\.1\s*$/m.test(
      fs.readFileSync(maria.cfgFile, "utf8"),
    );
  } catch {
    bindOk = true;
  } // ยังไม่เคยเริ่ม: ค่าที่โปรแกรมเขียนให้เป็น 127.0.0.1 เสมอ
  return [
    { id: "web", ok: true },
    { id: "db", ok: bindOk },
    {
      id: "rootpw",
      ok: (settings.mariadbPassword || "").length >= 16 || !maria.installed(),
    },
    {
      id: "studiopw",
      ok: !isDefaultPassword(maria, path.join(__dirname, "admin")),
    },
    { id: "lock", ok: true },
  ];
});
async function checkNode(force) {
  const releases = await runtimes.releases(force);
  settings.lastNodeCheck = Date.now();
  saveSettings();
  return releases;
}
ipcMain.handle("node:status", () => runtimes.status());
ipcMain.handle("node:check", (_e, force) => checkNode(!!force));
ipcMain.handle("node:manage", async (_e, action, version) => {
  await manageNode(action, version);
  return runtimes.status();
});

ipcMain.handle("comp:list", () => compList());
ipcMain.handle("comp:check", async (_e, force) => {
  try {
    const remote = await checkUpdates(!!force);
    return { ok: true, remote, ...compList() };
  } catch (e) {
    return {
      ok: false,
      error:
        e.code === "ENOTFOUND" || /fetch failed/i.test(e.message)
          ? "เชื่อมต่ออินเทอร์เน็ตไม่ได้"
          : e.message,
    };
  }
});
ipcMain.handle("comp:install", (_e, { version, repair }) => updateMariaDb({ version, repair }));
ipcMain.handle("comp:restore", (_e, id) => updateMariaDb({ restoreId: id }));
ipcMain.handle("comp:remove", (_e, version) => {
  if (installing) return { ok: false, error: "Installation running" };
  try {
    newInstaller().remove(String(version));
    return { ok: true, ...compList() };
  } catch (e) {
    return fail(e);
  }
});
ipcMain.handle("comp:auto", (_e, on) => {
  settings.autoCheckUpdates = !!on;
  saveSettings();
  return { ok: true };
});
ipcMain.handle("comp:backups", () => {
  fs.mkdirSync(maria.backupsDir, { recursive: true });
  return shell.openPath(maria.backupsDir);
});

/* ธีม/ภาษา: เก็บไว้ที่ main เพื่อให้ DB Studio (เปิดในเบราว์เซอร์) ใช้ธีมเดียวกับแผงควบคุม */
const UI_KEYS = ["skin", "theme", "accent", "lang", "motion", "ambient"];
ipcMain.handle("ui:save", (_e, prefs) => {
  const clean = {};
  for (const k of UI_KEYS)
    if (typeof prefs?.[k] === "string" || typeof prefs?.[k] === "boolean")
      clean[k] =
        typeof prefs[k] === "string" ? prefs[k].slice(0, 24) : prefs[k];
  settings.ui = clean;
  saveSettings();
  return { ok: true };
});
ipcMain.handle("ui:get", () => settings.ui);

ipcMain.handle("mariadb:choose-base", async () => {
  if (maria.running || maria.starting || installing || backup?.active)
    return {
      ok: false,
      error: "Stop MariaDB before changing its installation folder",
    };
  const r = await dialog.showOpenDialog(win, {
    properties: ["openDirectory"],
    title: "Choose MariaDB installation folder",
  });
  if (r.canceled) return { ok: false, cancelled: true };
  const base = r.filePaths[0];
  const existing = settings.mariadbBasedir;
  settings.mariadbBasedir = base;
  if (!maria.installed()) {
    settings.mariadbBasedir = existing;
    return {
      ok: false,
      error: "MariaDB server or initialization tool not found",
    };
  }
  if (fs.existsSync(maria.dataDir)) {
    settings.mariadbBasedir = existing;
    return {
      ok: false,
      error:
        "Existing database detected. Do not change binaries without a verified backup and compatible migration.",
    };
  }
  saveSettings();
  pushStatus();
  return { ok: true };
});
ipcMain.handle("mariadb:start", async (_e, port) => {
  if (installing) return { ok: false, error: "Installation running" };
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    return { ok: false, error: "พอร์ตต้องเป็นตัวเลข 1–65535" };
  if (n === Number(settings.adminPort) || (server && n === Number(settings.port)) ||
      (phpServer && n === Number(settings.phpPort)))
    return { ok:false, error:"Choose a different MariaDB port" };
  settings.mariadbPort = n;
  saveSettings();
  try {
    await maria.start();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
ipcMain.handle("mariadb:stop", async () => {
  try {
    if (installing) throw Error("Installation running");
    if (backup?.active) throw Error("Wait for database backup to finish");
    await maria.stop();
    await closeIdleControl();
    pushStatus();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
ipcMain.handle("mariadb:copy", () => {
  clipboard.writeText(maria.password());
  log("info", "คัดลอกรหัสผ่านผู้ใช้ root ของ MariaDB แล้ว");
  return { ok: true };
});

/* ปุ่มหน้าต่าง (traffic lights) สำหรับ Windows/Linux ที่ใช้หน้าต่างแบบไร้กรอบ */
const winOf = (e) => BrowserWindow.fromWebContents(e.sender);
ipcMain.handle("win:minimize", (e) => winOf(e)?.minimize());
ipcMain.handle("win:maximize", (e) => {
  const w = winOf(e);
  if (w) {
    w.isMaximized() ? w.unmaximize() : w.maximize();
  }
});
ipcMain.handle("win:close", (e) => winOf(e)?.close());

ipcMain.handle("clip:write", (_e, text) => {
  clipboard.writeText(String(text).slice(0, 500000));
  return { ok: true };
});
ipcMain.handle("open:dbadmin", async () => {
  if (!maria.running || quitting || maintaining) return { ok:false, error:"MariaDB is not ready" };
  try {
    const admin = await ensureControl();
    pushStatus();
    await shell.openExternal(admin.adminUrl);
    return { ok:true };
  } catch (e) { return fail(e); }
});

/* ---------- หน้าต่าง / วงจรชีวิต ---------- */
function createWindow() {
  const isMac = process.platform === "darwin";
  const opts = {
    width: 980,
    height: 850,
    minWidth: 720,
    minHeight: 600,
    title: "JSAMPP Panel",
    icon: path.join(__dirname, "renderer", "icon.png"),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
  if (isMac) {
    // macOS: ปุ่ม traffic lights จริง + พื้นหลังโปร่งแสง (vibrancy)
    Object.assign(opts, {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 18 },
      vibrancy: "under-window",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
    });
  } else {
    // Windows/Linux: หน้าต่างไร้กรอบ วาดปุ่มแบบ macOS เอง
    Object.assign(opts, {
      frame: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1e20" : "#f2f2f5",
    });
  }
  win = new BrowserWindow(opts);
  win.on("close", event => {
    if (!quitting && panelServices.tray) {
      event.preventDefault();
      win.hide();
      return;
    }
    if (maintaining) {
      event.preventDefault();
      log("warn", "Please wait for maintenance to finish before closing JSAMPP.");
    }
  });
  win.once("ready-to-show", () => {
    if (!panelServices.tray || !process.argv.includes("--jsampp-login")) win.show();
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

if (!smokeMode && !app.requestSingleInstanceLock()) app.exit(0);
function showPanel() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
app.on("second-instance", showPanel);
app.on("activate", showPanel);
app.setName("JSAMPP Panel");
// ล็อกหน้าต่างให้เปิดได้แค่หน้าของโปรแกรมเอง: ห้ามนำทางไปที่อื่น ห้ามเปิดหน้าต่างใหม่ ห้ามขอสิทธิ์กล้อง/ไมค์/ตำแหน่ง ฯลฯ
app.on("web-contents-created", (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e, url) => {
    if (
      url !==
      require("url").pathToFileURL(
        path.join(__dirname, "renderer", "index.html"),
      ).href
    )
      e.preventDefault();
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
});

app.whenReady().then(() => {
  // ตัวติดตั้งเรียกด้วย --init: สร้าง Documents/JSAdmin/htdocs พร้อมไฟล์ตัวอย่าง แล้วออกทันที
  if (process.argv.includes("--init")) {
    try {
      loadSettings();
      return app.exit(0);
    } catch (e) {
      console.error(e.message);
      return app.exit(1);
    }
  }
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) =>
    cb(false),
  );
  if (process.platform === "darwin") {
    try {
      app.dock.setIcon(
        nativeImage.createFromPath(
          path.join(__dirname, "build", "icon-macos.png"),
        ),
      );
    } catch { }
  }
  try {
    loadSettings();
  } catch (e) {
    dialog.showErrorBox("JSAMPP data location", e.message);
    return app.exit(1);
  }
  // Homebrew MariaDB is user-installed; do not run brew or start an external service automatically.
  if (
    process.platform === "darwin" &&
    !settings.mariadbBasedir &&
    !resolveBase() &&
    !fs.existsSync(path.join(settings.dataRoot, "mariadb", "data"))
  ) {
    const base = ["/opt/homebrew/opt/mariadb", "/usr/local/opt/mariadb"].find(
      (d) =>
        ["bin/mariadbd", "bin/mariadb-install-db"].every((n) =>
          fs.existsSync(path.join(d, n)),
        ),
    );
    if (base) {
      settings.mariadbBasedir = base;
      saveSettings();
    }
  }
  maria = new MariaDb({
    settings,
    save: saveSettings,
    resolveBase,
    dataRoot: settings.dataRoot,
    log,
    onChange: pushStatus,
  });
  runtimes = new NodeRuntimes(
    path.join(app.getPath("userData"), "node-runtimes"),
    {
      bundledRoot: path.join(
        app.isPackaged ? process.resourcesPath : __dirname,
        "runtime",
        "node-runtimes",
      ),
      inUse: (version) => !!projects?.runtimeInUse(version),
      onChange: pushStatus,
      onProgress: (version, pct) => send("node:progress", { version, pct }),
    },
  );
  backup = new BackupScheduler({
    maria,
    root: path.join(maria.backupsDir, "scheduled"),
    settings,
    save: saveSettings,
    log,
  });
  backup.start();
  panelServices = new PanelServices(require("electron"), settings, saveSettings, showPanel,
    path.join(app.getPath("userData"), "logs"));
  try { panelServices.updateTray(); } catch (e) { log("warn", e.message); }
  createWindow();
  if (smokeMode) {
    (async () => {
      try {
        if (win.webContents.isLoading())
          await new Promise((ok, bad) => {
            win.webContents.once("did-finish-load", ok);
            win.webContents.once("did-fail-load", (_e, code, msg) =>
              bad(Error(msg + " " + code)),
            );
          });
        const nodePanel = await win.webContents
          .executeJavaScript(`(async () => {
    const state = await window.api.node.status();
    return Array.isArray(state.installed) && typeof window.createRuntimeManager === 'function' &&
      typeof window.Updates?.open === 'function' && !!document.getElementById('tab-node');
  })()`);
        if (!nodePanel) throw Error("Node manager failed to load");
        const storagePanel = await win.webContents
          .executeJavaScript(`(async () => {
    document.getElementById('storage-open').click();
    const dialog = document.getElementById('storage-dialog');
    for (let attempt = 0; attempt < 100 && document.getElementById('storage-refresh').disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const ready = dialog.open && dialog.querySelector('#storage-list section') &&
      document.getElementById('storage-clean').disabled;
    dialog.close();
    return !!ready;
  })()`);
        if (!storagePanel) throw Error("Project storage failed to load");
        const getPort = () =>
          new Promise((ok, bad) => {
            const n = require("net").createServer();
            n.once("error", bad);
            n.listen(0, "127.0.0.1", () => {
              const p = n.address().port;
              n.close(() => ok(p));
            });
          });
        settings.adminPort = await getPort();
        const wp = await getPort();
        await win.webContents.executeJavaScript(`
          document.getElementById("web-port").value = ${wp};
          const mode = document.getElementById("web-mode");
          mode.value = "node";
          mode.dispatchEvent(new Event("change", { bubbles: true }));
        `);
        if (server || webTransition) throw Error("Selecting a mode started the web server");
        await win.webContents.executeJavaScript(`
          document.getElementById("web-toggle").click();
        `);
        for (let i=0; i<100 && (!server || webTransition); i++)
          await new Promise(resolve => setTimeout(resolve,50));
        if (!server || !nodeOnly || phpServer || maria.running)
          throw Error("Node-only mode started the wrong services");
        if ((await fetch("http://localhost:" + wp + "/php-demo/")).status !== 404)
          throw Error("Node-only mode exposed PHP");
        if (findCgi()) {
          const pp = await getPort();
          const started = await startPhp(pp);
          if (!started.ok) throw Error(started.error);
          await stopServer();
          const admin = await fetch("http://localhost:" + pp + "/jsadmin/");
          if (!admin.ok || !admin.url.endsWith("/jsadmin/") || !phpServer || server)
            throw Error("PHP-only DB Studio failed");
          await stopPhp();
          if (control) throw Error("Idle admin listener");
        } else await stopServer();
        const result = await startServer(wp);
        if (!result.ok) throw Error(result.error);
        if (findCgi()) {
          const phpPort = await getPort();
          const phpStart = await win.webContents.executeJavaScript("window.api.startPhp(" + phpPort + ")");
          if (!phpStart.ok) throw Error(phpStart.error);
          await Promise.all([wp, phpPort].map(async port => {
            const response = await fetch("http://localhost:" + port + "/php-demo/");
            if (!response.ok || !/PHP \d+\.\d+/.test(await response.text()))
              throw Error("PHP demo failed on " + port);
          }));
          const stopped = await win.webContents.executeJavaScript("window.api.stopPhp()");
          if (!stopped.ok || phpServer || !server) throw Error("PHP stop affected web server");
        }
        const serviceCheck = await win.webContents.executeJavaScript(`(async () => {
          document.getElementById("settings-btn").click();
          const count = document.querySelectorAll("[data-service-option]").length;
          const enabled = await window.api.services.set("preventSleep", true);
          const disabled = await window.api.services.set("preventSleep", false);
          document.getElementById("settings-dialog").close();
          return count === 7 && enabled.awake && !disabled.awake;
        })()`);
        if (!serviceCheck) throw Error("Service preferences or power blocker failed");
        if (process.platform === "win32") {
          panelServices.set("tray", true);
          win.close();
          if (win.isDestroyed() || win.isVisible()) throw Error("Close to tray failed");
          showPanel();
          if (!win.isVisible()) throw Error("Restore from tray failed");
          panelServices.set("tray", false);
        }
        if (app.isPackaged) {
          const profile = require("./release-info.json").profile;
          if (profile !== "core") {
            const rt = runtimes.resolve("auto");
            if (!rt) throw Error("Bundled Node missing");
            const exec = require("child_process").execFileSync;
            exec(rt.node, ["--version"], { timeout: 10000 });
            exec(rt.node, [rt.npm, "--version"], { timeout: 15000 });
            if (profile === "full") {
              if (!maria.installed()) throw Error("Bundled MariaDB missing");
              settings.mariadbPort = await getPort();
              await maria.start();
              const db = await maria.connect();
              try {
                const [rows] = await db.query("SELECT 1 AS ok");
                if (rows[0].ok !== 1) throw Error("MariaDB query failed");
              } finally {
                await db.end();
                await maria.stop();
              }
            }
          }
        }
        const r = await fetch(new URL(control.url).origin + "/portal/");
        if (!r.ok || !(await r.text()).includes("Workspace Tools"))
          throw Error("Portal smoke failed");
        const portal = new BrowserWindow({ show: false, webPreferences: {
          contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
        } });
        try {
          await portal.loadURL(control.url);
          const saved = await portal.webContents.executeJavaScript(`(async () => {
            const wait = () => new Promise(resolve => setTimeout(resolve, 50));
            for (let i = 0; i < 100 && !document.querySelector(".manage-service"); i++) await wait();
            document.querySelector(".manage-service").click();
            const form = document.getElementById("service-form");
            form.querySelector("input[type=number]").value = "768";
            form.querySelector("input[type=checkbox]").checked = true;
            form.requestSubmit();
            for (let i = 0; i < 100 && document.getElementById("service-dialog").open; i++) await wait();
            return document.getElementById("service-name").textContent;
          })()`);
          const policy = projects.summary().find(p => p.id === saved)?.servicesPolicy;
          if (policy?.memoryMB !== 768 || !policy.restart) throw Error("Portal service settings failed");
        } finally { portal.destroy(); }
        const security = await win.webContents.executeJavaScript(
          'typeof window.require === "undefined" && typeof window.process === "undefined"',
        );
        if (!security) throw Error("Renderer Node integration enabled");
        await stopServer();
        await backup.stop();
        if (process.env.JSAMPP_SMOKE_MARKER)
          fs.writeFileSync(
            process.env.JSAMPP_SMOKE_MARKER,
            "JSAMPP_ELECTRON_SMOKE_OK",
          );
        console.log("JSAMPP_ELECTRON_SMOKE_OK");
        app.exit(0);
      } catch (e) {
        console.error(e);
        await stopPhp();
        await stopServer();
        await backup.stop();
        await maria?.stop().catch(() => { });
        app.exit(1);
      }
    })();
    return;
  }

  // The database should be ready before launching any selected Node applications.
  (async () => {
    if (panelServices.prefs.database && maria.installed()) {
      try { await maria.start(); } catch (e) { fail(e); }
    }
    if (!quitting && panelServices.prefs.web) await startServer(settings.port);
    if (!quitting && panelServices.prefs.php) await startPhp(settings.phpPort);
  })().catch(fail);
  // Application updates are informational only: no unattended execution of downloaded code.
  if (app.isPackaged)
    setTimeout(async () => {
      try {
        const u = await releaseStatus(
          app.getVersion(),
          require("./release-info.json"),
        );
        if (u.available && !quitting)
          log(
            "info",
            `JSAMPP ${u.latest} available — Settings → Software Update`,
          );
      } catch { }
    }, 8000);
  // ตรวจเวอร์ชันใหม่เงียบๆ วันละครั้ง (ปิดได้ในหน้า "ส่วนประกอบ")
  function checkDaily() {
    if (settings.autoCheckUpdates === false || quitting) return;
    const due = (at) => Date.now() - (at || 0) >= 86400000;
    if (
      !installing &&
      supported().mariadb &&
      !maria.active()?.custom &&
      due(settings.lastUpdateCheck)
    )
      checkUpdates().catch((e) => log("warn", "MariaDB: " + e.message));
    if (due(settings.lastNodeCheck))
      checkNode(false).catch((e) => log("warn", "Node.js: " + e.message));
  }
  setTimeout(checkDaily, 5000);
  setInterval(checkDaily, 3600000).unref();
});
// ปิดโปรแกรม: หยุดทุกบริการให้เรียบร้อยก่อน (โดยเฉพาะ MariaDB ต้องปิดอย่างสุภาพเพื่อไม่ให้ข้อมูลเสียหาย)
app.on("before-quit", (e) => {
  if (quitting) return;
  e.preventDefault();
  if (maintaining) { log("warn", "Finish maintenance before quitting."); return; }
  quitting = true;
  Promise.allSettled([
    stopServer(),
    stopPhp(),
    (async () => {
      await backup?.stop();
      await maria?.stop();
    })(),
  ]).finally(async () => {
    await control?.stop();
    panelServices?.close();
    app.exit(0);
  });
});
app.on("window-all-closed", () => app.quit());
