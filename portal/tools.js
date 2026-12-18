"use strict";
let toolData = null,
    toolTab = "runtime",
    toolBusy = false;
const toolTabs = () => [
    ["runtime", "Node.js"],
    ["backup", L("สำรองข้อมูล", "Backups")],
    ["https", L("HTTPS ในเครื่อง", "Local HTTPS")],
    ["plugins", L("ปลั๊กอิน", "Plugins")],
];
function toolNotice(s) {
    $("tool-notice").textContent = s;
}
function toolSection(title, detail) {
    const s = node("section", undefined, "config-group");
    s.append(node("h3", title), node("p", detail, "hint"));
    $("tools-content").append(s);
    return s;
}
function toolBtn(parent, label, fn, style = "button") {
    const b = button(
        label,
        async () => {
            if (toolBusy) return;
            toolBusy = true;
            toolNotice(L("กำลังดำเนินการ…", "Working…"));
            try {
                await fn();
                toolNotice(L("สำเร็จ", "Done"));
            } catch (e) {
                toolNotice(e.message);
            } finally {
                toolBusy = false;
            }
        },
        style,
    );
    parent.append(b);
    return b;
}
async function loadTools(draw = true) {
    toolData = await api("tools");
    window.workspaceHttps = toolData.https;
    const dl = $("node-versions");
    dl.replaceChildren(
        ...["auto", "system", ...toolData.runtimes.installed].map((v) => {
            const o = node("option");
            o.value = v;
            return o;
        }),
    );
    if (draw) drawTools();
    render();
}
function drawTools() {
    if (!toolData) return;
    const data = toolData;
    $("tools-tabs").replaceChildren(
        ...toolTabs().map(([id, label]) =>
            button(
                label,
                () => {
                    if (!toolBusy) {
                        toolTab = id;
                        drawTools();
                    }
                },
                "button " + (id === toolTab ? "selected" : ""),
            ),
        ),
    );
    $("tools-content").replaceChildren();
    if (toolTab === "runtime") {
        const host = node("section");
        $("tools-content").append(host);
        const manager = window.createRuntimeManager(host, {
            status: async () => toolData.runtimes,
            check: async (force) => {
                const result = await api("releases" + (force ? "?force=1" : ""));
                await loadTools(false);
                return result.releases;
            },
            manage: async (action, version) => {
                await api("tools/runtime-" + action, { version });
                await loadTools(false);
                return toolData.runtimes;
            },
        });
        manager.refresh();
        manager.check();
    }
    if (toolTab === "backup") {
        const b = data.backup,
            c = b.config,
            s = toolSection(
                L("ตั้งเวลาสำรองข้อมูลอัตโนมัติ", "Automatic Backup Scheduler"),
                L(
                    "สำรอง MariaDB แบบ SQL + gzip ขณะฐานข้อมูลเปิดอยู่ • ทำงานเมื่อแอปเปิดเท่านั้น • เก็บไฟล์ตามจำนวนที่กำหนด",
                    "Save compressed SQL backups while JSAMPP and MariaDB are running. Choose how many files to keep.",
                ),
            );
        const enabled = check(
            s,
            L("เปิดการสำรองอัตโนมัติ", "Enable automatic backups"),
            c.enabled,
        ),
            db = field(
                s,
                L(
                    "Database names (คั่นด้วย comma)",
                    "Database names (comma-separated)",
                ),
                c.databases.join(", "),
            ),
            interval = field(
                s,
                L("ทุกกี่ชั่วโมง", "Interval in hours"),
                c.intervalHours,
                "number",
            ),
            retain = field(
                s,
                L("จำนวนไฟล์ที่เก็บ", "Files to keep"),
                c.retain,
                "number",
            );
        s.append(
            node(
                "p",
                L("ล่าสุด: ", "Last backup · ") +
                (c.lastSuccess
                    ? new Date(c.lastSuccess).toLocaleString(window.__lang)
                    : "—"),
            ),
            node("p", c.lastError || "", "hint"),
        );
        const save = () =>
            api("tools/backup-config", {
                enabled: enabled.checked,
                databases: db.value
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                intervalHours: Number(interval.value),
                retain: Number(retain.value),
            });
        toolBtn(
            s,
            L("บันทึกตารางสำรอง", "Save schedule"),
            async () => {
                await save();
                await loadTools();
            },
            "primary",
        );
        toolBtn(s, L("สำรองตอนนี้", "Back up now"), async () => {
            await save();
            await api("tools/backup-run", {});
            await loadTools();
        });
        const list = toolSection(
            L("ประวัติการสำรองข้อมูล", "Backup history"),
            L(
                "ไฟล์อยู่ใน mariadb/backups/scheduled ของ data root",
                "Files are saved under mariadb/backups/scheduled in the data folder.",
            ),
        );
        for (const f of b.files)
            list.append(
                node(
                    "p",
                    f.name + " · " + Math.ceil(f.size / 1024) + " KB",
                    "service-row",
                ),
            );
    }
    if (toolTab === "https") {
        const h = data.https,
            s = toolSection(
                L("HTTPS ในเครื่อง", "Local HTTPS"),
                L(
                    "HTTPS เฉพาะ loopback สำหรับเว็บไซต์ใน htdocs; DB Studio ยังแยก origin เดิม • ต้องติดตั้ง CA ด้วยตัวเองในเครื่องที่เชื่อถือเท่านั้น",
                    "Loopback HTTPS for sites in htdocs. DB Studio keeps its own origin. Install the CA manually on trusted devices only.",
                ),
            );
        s.append(
            node(
                "p",
                h.enabled
                    ? L("● เปิด HTTPS อยู่", "● HTTPS enabled")
                    : L("ปิด HTTPS อยู่", "HTTPS disabled"),
            ),
        );
        const port = field(s, L("พอร์ต HTTPS", "HTTPS port"), h.port, "number");
        toolBtn(
            s,
            h.enabled
                ? L("อัปเดตใบรับรอง / Port", "Update certificate / port")
                : L("เปิด HTTPS", "Enable HTTPS"),
            async () => {
                await api("tools/https-enable", { port: Number(port.value) });
                await loadTools();
            },
            "primary",
        );
        toolBtn(s, L("ปิด HTTPS", "Disable HTTPS"), async () => {
            await api("tools/https-disable", {});
            await loadTools();
        });
        if (h.ca) {
            const a = node(
                "a",
                L("ดาวน์โหลด Local CA (.pem)", "Download local CA (.pem)"),
                "button",
            );
            a.href =
                "data:application/x-pem-file;charset=utf-8," + encodeURIComponent(h.ca);
            a.download = "JSAMPP-Local-CA.pem";
            s.append(a);
            s.append(
                node(
                    "p",
                    L(
                        "CA มีสิทธิ์ออกใบรับรอง: เก็บ private key ให้ปลอดภัย และลบ CA ออกจาก trust store เมื่อเลิกใช้",
                        "This CA can issue certificates. Protect its private key and remove it from the trust store when finished.",
                    ),
                    "hint",
                ),
            );
        }
        s.append(node("p", "Hosts: " + (h.hosts.join(", ") || "—"), "hint"));
    }
    if (toolTab === "plugins") {
        const s = toolSection(
            L("จัดการปลั๊กอิน", "Plugin Manager"),
            L(
                "รองรับ declarative project template plugins API v1 • ไม่เรียกใช้ JavaScript ของปลั๊กอินใน Electron • ตรวจสอบโค้ด template ก่อน Start",
                "Supports declarative project templates (API v1). Electron does not execute plugin JavaScript. Review the template code before starting.",
            ),
        );
        const manifest = field(
            s,
            L("ข้อมูลปลั๊กอิน (JSON)", "Plugin manifest (JSON)"),
            "",
            "textarea",
        );
        const example = {
            apiVersion: 1,
            id: "starter",
            name: "Static starter",
            description: "HTML starter template",
            templates: [
                {
                    id: "html",
                    name: "HTML website",
                    files: {
                        "index.html":
                            '<!doctype html><html lang="en"><title>Hello</title><h1>Hello JSAMPP</h1></html>',
                    },
                },
            ],
        };
        toolBtn(s, L("โหลดตัวอย่าง manifest", "Load sample manifest"), async () => {
            manifest.value = JSON.stringify(example, null, 2);
        });
        toolBtn(
            s,
            L("ติดตั้ง Plugin", "Install plugin"),
            async () => {
                await api("tools/plugin-install", {
                    manifest: JSON.parse(manifest.value),
                });
                await loadTools();
            },
            "primary",
        );
        for (const p of data.plugins) {
            const g = toolSection(p.name, p.description || p.id);
            toolBtn(
                g,
                p.enabled ? L("ปิดใช้งาน", "Disable") : L("เปิดใช้งาน", "Enable"),
                async () => {
                    await api("tools/plugin-enable", { id: p.id, enabled: !p.enabled });
                    await loadTools();
                },
            );
            toolBtn(g, L("ถอนการติดตั้ง", "Uninstall"), async () => {
                if (
                    !confirm(
                        L(
                            "ถอน plugin? โปรเจกต์ที่สร้างไว้จะไม่ถูกลบ",
                            "Uninstall this plugin? Existing projects will be kept.",
                        ),
                    )
                )
                    return;
                await api("tools/plugin-remove", { id: p.id });
                await loadTools();
            });
            if (p.enabled)
                for (const t of p.templates) {
                    const name = field(
                        g,
                        t.name + L(" · ชื่อโปรเจกต์", " · Project name"),
                        "",
                    );
                    toolBtn(g, L("สร้างโปรเจกต์", "Create project"), async () => {
                        await api("tools/plugin-create", {
                            id: p.id,
                            template: t.id,
                            name: name.value.trim(),
                        });
                        await refresh();
                    });
                }
        }
    }
}
$("nav-tools").addEventListener("click", async () => {
    try {
        await loadTools();
        $("tools").showModal();
    } catch (e) {
        notice(e.message);
    }
});
loadTools(false).catch(() => { });
