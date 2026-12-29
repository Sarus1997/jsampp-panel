"use strict";
const fs = require("node:fs");
const path = require("node:path");

class ActivityLog {
  constructor(dir, limit = 5 * 1024 * 1024) {
    this.dir = dir;
    this.file = path.join(dir, "jsampp.log");
    this.limit = limit;
    this.pending = [];
    this.bytes = 0;
    this.dropped = 0;
  }
  append(source, text) {
    if (this.bytes >= 256 * 1024) { this.dropped++; return; }
    const line = JSON.stringify({ time: new Date().toISOString(), source, text: String(text).slice(0, 4000) }) + "\n";
    if (Buffer.byteLength(line) > this.limit) return;
    this.pending.push(line);
    this.bytes += Buffer.byteLength(line);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000).unref();
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending.length) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const current = fs.lstatSync(this.file, { throwIfNoEntry: false });
      if (current && (!current.isFile() || current.nlink !== 1)) throw Error("Invalid log file");
      let size = current?.size || 0;
      if (this.dropped) this.pending.push(JSON.stringify({ dropped: this.dropped }) + "\n");
      let batch = "";
      for (const line of this.pending) {
        const bytes = Buffer.byteLength(line);
        if (size + bytes > this.limit) {
          if (batch) fs.appendFileSync(this.file, batch, { mode: 0o600 });
          if (fs.existsSync(this.file + ".1")) fs.renameSync(this.file + ".1", this.file + ".2");
          fs.renameSync(this.file, this.file + ".1");
          batch = "";
          size = 0;
        }
        batch += line;
        size += bytes;
      }
      if (batch) fs.appendFileSync(this.file, batch, { mode: 0o600 });
      this.error = null;
    } catch (e) {
      this.error = e.message;
      console.warn("JSAMPP log:", e.message);
    } finally {
      this.pending = [];
      this.bytes = this.dropped = 0;
    }
  }
}

class PanelServices {
  constructor(electron, settings, save, show, dir) {
    this.electron = electron;
    this.settings = settings;
    this.save = save;
    this.show = show;
    this.activity = new ActivityLog(dir);
    this.prefs = settings.services || {};
    this.canLogin = process.platform === "win32" || (process.platform === "darwin" && electron.app.isPackaged);
    this.loginOptions = process.platform === "win32" ? {
      name: "JSAMPP Panel", path: process.execPath,
      args: [...(electron.app.isPackaged ? [] : [electron.app.getAppPath()]), "--jsampp-login"],
    } : {};
  }
  status() {
    return {
      ...this.prefs, canLogin: this.canLogin,
      login: this.canLogin && this.electron.app.getLoginItemSettings(this.loginOptions).openAtLogin,
      awake: this.blocker != null, logError: this.activity.error,
    };
  }
  set(key, value) {
    if (typeof value !== "boolean" || !["login", "tray", "web", "php", "python", "database", "preventSleep", "logs"].includes(key))
      throw Error("Invalid service preference");
    if (key === "login") {
      if (!this.canLogin) throw Error("Login startup unavailable");
      this.electron.app.setLoginItemSettings({ ...this.loginOptions, openAtLogin: value });
      if (this.status().login !== value) throw Error("Check startup permissions in system settings.");
      return;
    }
    const before = this.prefs;
    this.settings.services = this.prefs = { ...before, [key]: value };
    try {
      if (key === "tray") this.updateTray();
      if (key === "logs" && !value) this.activity.flush();
      this.save();
    } catch (e) {
      this.settings.services = this.prefs = before;
      this.updateTray();
      throw e;
    }
  }
  updateTray() {
    const { app, Tray, Menu, nativeImage } = this.electron;
    if (!this.prefs.tray) {
      this.tray?.destroy();
      this.tray = null;
    } else if (!this.tray) {
      const icon = nativeImage.createFromPath(path.join(__dirname, "../renderer/icon.png"));
      if (icon.isEmpty()) throw Error("Cannot load tray icon");
      this.tray = new Tray(icon.resize({ width: 20, height: 20 }));
      this.tray.setToolTip("JSAMPP Panel");
      this.tray.on("click", this.show);
      this.tray.setContextMenu(Menu.buildFromTemplate([
        { label: "เปิด JSAMPP Panel / Show", click: this.show },
        { type: "separator" },
        { label: "หยุดบริการและออก / Quit", click: () => app.quit() },
      ]));
    }
  }
  power(running) {
    const blocker = this.electron.powerSaveBlocker;
    if (running && this.prefs.preventSleep) {
      if (this.blocker == null) this.blocker = blocker.start("prevent-app-suspension");
    } else if (this.blocker != null) {
      blocker.stop(this.blocker);
      this.blocker = null;
    }
  }
  log(source, text) {
    if (this.prefs.logs) this.activity.append(source, text);
  }
  close() {
    this.power(false);
    this.tray?.destroy();
    this.activity.flush();
  }
}
module.exports = { ActivityLog, PanelServices };
