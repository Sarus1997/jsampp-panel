"use strict";
function L(th, en) {
    return window.__lang === "en" ? en : th;
}
function refreshLanguage() {
    if (loaded) render();
    else if ($("projects").firstChild) showAuthorizationHint();
    const project = items.find((item) => item.id === logging);
    if (project) drawLogs(project);
}
function showAuthorizationHint() {
    $("projects").replaceChildren(
        node(
            "div",
            L(
                "เปิด Project Portal จากหน้าต่าง JSAMPP Panel เพื่อยืนยันสิทธิ์",
                "Open Project Portal from JSAMPP Panel to authorize this session.",
            ),
            "empty",
        ),
    );
}
const $ = (id) => document.getElementById(id);
let token = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(token)) {
    sessionStorage.setItem("jsampp.portal", token);
    history.replaceState(null, "", location.pathname);
} else token = sessionStorage.getItem("jsampp.portal") || "";
let items = [],
    runningOnly = false,
    editing = null,
    logging = null,
    refreshPromise = null,
    loaded = false;
const actionsPending = new Set();
function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
}
function button(text, fn, cls = "button") {
    const b = node("button", text, cls);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
}
function notice(t) {
    $("message").textContent = t || "";
}
async function api(route, body) {
    const r = await fetch("/portal/api/" + route, {
        method: body ? "POST" : "GET",
        headers: {
            Authorization: "Bearer " + token,
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const d = await r.json();
    if (!r.ok)
        throw Error(
            r.status === 401
                ? L(
                    "โปรดเปิด Portal จาก JSAMPP Panel อีกครั้ง",
                    "Please reopen Portal from JSAMPP Panel.",
                )
                : d.error || L("คำขอล้มเหลว", "Request failed"),
        );
    return d;
}
function drawLogs(p) {
    const output = $("log-text"),
        text = p.logs.join("\n") || L("ยังไม่มีบันทึก", "No logs yet");
    const bottom =
        output.scrollHeight - output.scrollTop - output.clientHeight < 40;
    if (output.textContent !== text) {
        output.textContent = text;
        if (bottom) output.scrollTop = output.scrollHeight;
    }
    $("log-status").textContent = p.diagnostic
        ? [
            p.diagnostic.role,
            p.diagnostic.phase,
            p.diagnostic.reason,
            p.diagnostic.hint,
        ]
            .filter(Boolean)
            .join(" · ")
        : p.message || "";
}
function openLogs(p) {
    logging = p.id;
    $("logs-title").textContent = p.name;
    drawLogs(items.find((x) => x.id === p.id) || p);
    if (!$("logs").open) $("logs").showModal();
    $("log-text").scrollTop = $("log-text").scrollHeight;
}
let sharing = null, shareHosts = [], selectedSite = null;
function showSharing() {
    $("shared-site").hidden = !sharing;
    if (!sharing) return;
    $("shared-name").textContent = sharing.id + (sharing.paused ? L(" · พักการแชร์ระหว่างอัปเดต", " · Paused for maintenance") : "");
    $("shared-url").href = sharing.url;
    $("shared-url").textContent = sharing.url;
}
function openShare(p) {
    selectedSite = p.id;
    $("share-name").textContent = p.name;
    $("share-host").replaceChildren(...shareHosts.map(ip => new Option(ip, ip)));
    $("share-error").textContent = "";
    $("share-scope").textContent = p.config.publicDir
        ? L("ตรวจว่าโฟลเดอร์นี้มีเฉพาะไฟล์เว็บที่เผยแพร่ได้ เช่น HTML, CSS และ JS — ",
            "Check this folder for public web assets only, including HTML, CSS and JS — ") +
            (p.config.publicDir === "." ? p.name : p.name + "/" + p.config.publicDir)
        : L("เปิดเฉพาะบริการของโปรเจกต์นี้ ใช้สคริปต์ start สำหรับใช้งานจริงเท่านั้น",
            "Only this project’s services are shared. Use a production start script.");
    $("share-site").showModal();
}
async function updateSharing(open) {
    const button = $(open ? "share-submit" : "unshare");
    button.disabled = true;
    try {
        await api(open ? "share" : "unshare", open ? {
            id: selectedSite, host: $("share-host").value,
            port: Number($("share-port").value), confirm: true,
        } : { id: sharing.id });
        if (open) $("share-site").close();
        notice(open ? "" : L("ปิดการเข้าถึงภายนอกแล้ว", "Sharing stopped."));
        if (refreshPromise) await refreshPromise;
        await refresh();
    } catch (e) {
        if (open && $("share-site").open) $("share-error").textContent = e.message;
        else notice(e.message);
    } finally { button.disabled = false; }
}
$("share-form").addEventListener("submit", event => {
    event.preventDefault();
    updateSharing(true);
});
$("unshare").addEventListener("click", () => updateSharing(false));

function refresh() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
        try {
            const d = await api("projects");
            items = d.projects;
            sharing = d.sharing;
            shareHosts = d.shareHosts;
            showSharing();
            loaded = true;
            render();
            if (logging) {
                const p = items.find((x) => x.id === logging);
                if (p) drawLogs(p);
            }
        } catch (e) {
            notice(e.message);
            if (!loaded) showAuthorizationHint();
        } finally {
            refreshPromise = null;
        }
    })();
    return refreshPromise;
}
function render() {
    const labels = {
        running: L("กำลังทำงาน", "Running"),
        starting: L("กำลังเริ่ม", "Starting"),
        stopped: L("หยุดอยู่", "Stopped"),
        stopping: L("กำลังหยุด", "Stopping"),
        static: L("Static · พร้อมใช้", "Static · Ready"),
        error: L("ผิดพลาด", "Error"),
    };
    const filtered = items.filter(
        (p) =>
            (!runningOnly || ["running", "starting"].includes(p.state)) &&
            p.name.toLowerCase().includes($("search").value.toLowerCase()),
    );
    $("total").textContent = items.length;
    $("running").textContent = items.filter(
        (p) => p.state === "running" || p.state === "static",
    ).length;
    $("services").textContent = items.reduce(
        (n, p) => n + p.processes.filter((x) => x.phase === "run").length,
        0,
    );
    const grid = $("projects");
    const active = document.activeElement;
    const focusId = active?.dataset?.focus;
    grid.replaceChildren();
    for (const p of filtered) {
        const card = node(
            "article",
            undefined,
            "project " + (p.state === "error" ? "project-error" : ""),
        );
        const top = node("div", undefined, "project-top"),
            name = node("div", undefined, "project-name");
        name.append(
            node("h3", p.name),
            node(
                "small",
                p.config.services?.map((s) => s.framework).join(" + ") ||
                L("เว็บไซต์แบบสแตติก", "Static website"),
            ),
        );
        const status = node("div", undefined, "status");
        status.append(
            node(
                "span",
                undefined,
                "dot " +
                (p.state === "running" || p.state === "static" ? "good" : p.state),
            ),
            document.createTextNode(labels[p.state] || p.state),
        );
        top.append(node("div", "▰", "folder-icon"), name, status);
        card.append(top);
        for (const s of p.config.services || []) {
            const row = node("div", undefined, "service-row");
            const proc = p.processes.find((x) => x.role === s.role);
            row.append(
                node("span", s.role + " · " + s.framework),
                node("span", `:${s.port}${proc?.pid ? " · PID " + proc.pid : ""}`),
            );
            card.append(row);
        }
        if (p.config.publicDir)
            card.append(
                node(
                    "div",
                    L("โฟลเดอร์เว็บ ", "Static root: ") + p.config.publicDir,
                    "service-row",
                ),
            );
        const link = node("a", p.url, "project-url");
        link.href = p.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        if (p.state !== "running" && p.state !== "static") {
            link.removeAttribute("href");
            link.removeAttribute("target");
            link.classList.add("unavailable");
            link.title = L(
                "เริ่มโปรเจกต์ให้พร้อมก่อนเปิดเว็บ",
                "Start the project before opening the site",
            );
            link.setAttribute("aria-disabled", "true");
        }
        card.append(link, node("div", p.message || "", "project-msg"));
        if (p.diagnostic)
            card.append(node("div", p.diagnostic.hint, "diagnostic-hint"));
        const actions = node("div", undefined, "actions");
        if (p.config.services?.length) {
            const active = ["starting", "running", "stopping"].includes(p.state);
            const b = button(
                p.cleaning
                    ? L("กำลังเก็บบริการ…", "Cleaning up…")
                    : active
                        ? L("หยุด", "Stop")
                        : p.state === "error"
                            ? L("ลองใหม่", "Retry")
                            : L("เริ่ม", "Start"),
                () => action(p, active ? "stop" : "start"),
                active ? "button danger" : "primary",
            );
            b.disabled =
                actionsPending.has(p.id) ||
                p.cleaning ||
                p.state === "stopping" ||
                !!p.error;
            b.dataset.focus = p.id + "-action";
            actions.append(b);
        }
        const config = button(L("ตั้งค่า", "Settings"), () => configure(p));
        config.disabled =
            actionsPending.has(p.id) ||
            p.cleaning ||
            ["running", "starting", "stopping"].includes(p.state);
        config.dataset.focus = p.id + "-config";
        const logs = button(
            p.state === "error"
                ? L("ดูข้อผิดพลาด", "View error")
                : L("บันทึก", "Logs"),
            () => openLogs(p),
            p.state === "error" ? "button danger" : "button",
        );
        logs.dataset.focus = p.id + "-logs";
        if (sharing?.id === p.id) config.disabled = true;
        actions.append(config, logs);
        if (!sharing && !p.error && ["running", "static"].includes(p.state)) {
            const share = button(L("แชร์เว็บไซต์", "Share website"), () => openShare(p));
            share.dataset.focus = p.id + "-share";
            actions.append(share);
        }
        const dbService = p.config.services?.find(
            (s) => s.role === "backend" || s.role === "app",
        );
        if (dbService && !dbService.env?.DB_USER) {
            const db = button(L("สร้าง DB", "Create DB"), async () => {
                if (
                    !confirm(
                        L(
                            "สร้างฐานข้อมูลและบัญชีเฉพาะโปรเจกต์ ",
                            "Create a database and account for ",
                        ) +
                        p.name +
                        L("? ต้องเปิด MariaDB ก่อน", "? MariaDB must be running."),
                    )
                )
                    return;
                try {
                    const d = await api("tools/database-provision", {
                        id: p.id,
                        role: dbService.role,
                    });
                    notice(
                        L("สร้างฐานข้อมูล ", "Created database ") +
                        d.result.database +
                        L(" แล้ว", "."),
                    );
                    refresh();
                } catch (e) {
                    notice(e.message);
                }
            });
            db.disabled =
                actionsPending.has(p.id) ||
                p.cleaning ||
                ["running", "starting", "stopping"].includes(p.state) ||
                !!p.error;
            actions.append(db);
        }
        if (
            ["running", "static"].includes(p.state) &&
            window.workspaceHttps?.enabled
        ) {
            const u = new URL(p.url);
            if (window.workspaceHttps.hosts.includes(u.hostname)) {
                u.protocol = "https:";
                u.port = window.workspaceHttps.port;
                const a = node("a", "HTTPS", "button");
                a.href = u.href;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                actions.append(a);
            }
        }
        card.append(actions);
        grid.append(card);
    }
    if (!filtered.length)
        grid.append(
            node(
                "div",
                L(
                    "ไม่พบโปรเจกต์ที่ตรงกัน • วางโฟลเดอร์ใน htdocs แล้วกดรีเฟรช",
                    "No matching projects. Place a folder in htdocs and refresh.",
                ),
                "empty",
            ),
        );
    if (focusId)
        Array.from(grid.querySelectorAll("[data-focus]"))
            .find((x) => x.dataset.focus === focusId)
            ?.focus({ preventScroll: true });
}
async function action(p, verb) {
    if (actionsPending.has(p.id) || p.cleaning) return;
    if (
        verb === "start" &&
        !confirm(
            L(
                "เชื่อถือโค้ดและ npm scripts ของ ",
                "Do you trust the code and npm scripts in ",
            ) +
            p.name +
            L(
                " หรือไม่? โปรแกรมอาจติดตั้ง dependencies และรันโค้ดด้วยสิทธิ์ผู้ใช้บนเครื่องนี้",
                "? Dependencies may be installed and code will run with your local permissions.",
            ),
        )
    )
        return;
    actionsPending.add(p.id);
    render();
    try {
        await api(verb, { id: p.id, trust: verb === "start" });
        notice(
            verb === "start"
                ? L("กำลังเริ่ม ", "Starting ") + p.name
                : L("หยุด ", "Stopped ") + p.name + L(" แล้ว", "."),
        );
    } catch (e) {
        notice(e.message);
    } finally {
        if (refreshPromise) await refreshPromise;
        await refresh();
        actionsPending.delete(p.id);
        render();
    }
}
$("copy-logs").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(
            $("log-status").textContent + "\n" + $("log-text").textContent,
        );
        $("copy-logs").textContent = L("คัดลอกแล้ว", "Copied");
        setTimeout(
            () => ($("copy-logs").textContent = L("คัดลอก Logs", "Copy logs")),
            1500,
        );
    } catch {
        const range = document.createRange();
        range.selectNodeContents($("log-text"));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    }
});
function field(parent, label, value, type = "text") {
    const l = node("label", undefined, "field");
    l.append(node("span", label));
    const i = node(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") i.type = type;
    i.value = value ?? "";
    if (type === "textarea") i.rows = 4;
    l.append(i);
    parent.append(l);
    return i;
}
function check(parent, label, value) {
    const l = node("label", undefined, "check"),
        i = node("input");
    i.type = "checkbox";
    i.checked = !!value;
    l.append(i, document.createTextNode(label));
    parent.append(l);
    return i;
}
function configure(p) {
    editing = { p, services: [] };
    $("config-title").textContent = p.name;
    const fields = $("config-fields");
    fields.replaceChildren();
    const cfg = p.config;
    for (const s of cfg.services || []) {
        const g = node("section", undefined, "config-group");
        g.append(node("h3", s.role + " · " + s.framework));
        const runtime = field(
            g,
            L(
                "Node runtime (auto, system หรือเวอร์ชันที่ติดตั้ง)",
                "Node runtime (auto, system or installed version)",
            ),
            s.runtime || "auto",
        );
        runtime.setAttribute("list", "node-versions");
        const dir = field(g, L("โฟลเดอร์ทำงาน", "Working directory"), s.dir),
            script = field(g, "npm script", s.script),
            port = field(g, L("พอร์ต", "Port"), s.port, "number"),
            env = field(
                g,
                L(
                    "ตัวแปรสภาพแวดล้อม (JSON object)",
                    "Environment variables (JSON object)",
                ),
                JSON.stringify(s.env || {}, null, 2),
                "textarea",
            ),
            install = check(
                g,
                L(
                    "ติดตั้ง dependencies เมื่อไม่มีหรือ Next.js CLI ไม่สมบูรณ์",
                    "Install missing dependencies or repair an incomplete Next.js CLI",
                ),
                s.install,
            );
        editing.services.push({ s, dir, script, port, env, install, runtime });
        fields.append(g);
    }
    const g = node("section", undefined, "config-group");
    g.append(node("h3", L("เส้นทางเว็บ", "Routing")));
    editing.publicDir = field(
        g,
        L(
            "Public directory (ไม่ใช้ Node frontend ให้ระบุโฟลเดอร์ที่มี index.html)",
            "Public directory (folder with index.html if there is no Node frontend)",
        ),
        cfg.publicDir,
    );
    editing.apiPrefix = field(
        g,
        L("คำนำหน้า API ของ backend", "Backend API prefix"),
        cfg.apiPrefix || "/api",
    );
    editing.mount = check(
        g,
        L(
            "ใช้ URL แบบ /ชื่อโปรเจกต์ (ต้องตั้ง base path ของ framework ให้ตรง)",
            "Use /project-name URLs (match the framework base path)",
        ),
        cfg.mount === "path",
    );
    editing.keepPrefix = check(
        g,
        L(
            "ส่ง prefix เดิมไปยัง frontend (Next.js basePath)",
            "Forward the original prefix to the frontend (Next.js basePath)",
        ),
        cfg.keepPrefix,
    );
    editing.spa = check(g, "SPA fallback", cfg.spa);
    fields.append(g);
    $("config").showModal();
}
$("config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const x = editing;
    if (!x) return;
    try {
        const config = {
            services: x.services.map((y) => ({
                ...y.s,
                runtime: y.runtime.value,
                dir: y.dir.value,
                script: y.script.value,
                port: Number(y.port.value),
                env: JSON.parse(y.env.value || "{}"),
                install: y.install.checked,
            })),
            publicDir: x.publicDir.value,
            apiPrefix: x.apiPrefix.value,
            mount: x.mount.checked ? "path" : "host",
            keepPrefix: x.keepPrefix.checked,
            spa: x.spa.checked,
        };
        await api("config", { id: x.p.id, config });
        $("config").close();
        notice(L("บันทึกการตั้งค่าแล้ว", "Settings saved"));
        refresh();
    } catch (err) {
        alert(err.message);
    }
});
document
    .querySelectorAll("[data-close]")
    .forEach((b) =>
        b.addEventListener("click", () => $(b.dataset.close).close()),
    );
$("logs").addEventListener("close", () => (logging = null));
$("refresh").addEventListener("click", () => {
    notice("");
    refresh();
});
$("search").addEventListener("input", render);
for (const [id, value] of [
    ["nav-projects", false],
    ["nav-running", true],
])
    $(id).addEventListener("click", () => {
        runningOnly = value;
        $("nav-projects").classList.toggle("active", !value);
        $("nav-running").classList.toggle("active", value);
        render();
    });
refresh();
setInterval(() => {
    if (loaded && !document.hidden) refresh();
}, 2000);
