"use strict";
function L(th, en) {
    return window.__lang === "en" ? en : th;
}
function refreshLanguage() {
    if (loaded) { showSharing(); render(); }
    else if ($("projects").firstChild) showAuthorizationHint();
    const project = items.find((item) => item.id === logging);
    if (project) drawLogs(project);
}
function showAuthorizationHint() {
    $("projects").replaceChildren(
        node(
            "div",
            L(
                "กลับไปที่ JSAMPP Panel กด “เปิด Portal” แล้วใช้แท็บที่เปิดใหม่",
                "Click Open Portal in JSAMPP Panel and use the newly opened tab.",
            ),
            "empty",
        ),
    );
}
const $ = (id) => document.getElementById(id);
let token = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(token)) {
    try { sessionStorage.setItem("jsampp.portal", token); } catch { /* private browsing */ }
    history.replaceState(null, "", location.pathname);
} else {
    try { token = sessionStorage.getItem("jsampp.portal") || ""; } catch { token = ""; }
}
window.addEventListener?.("hashchange", () => {
    if (/^#[a-f0-9]{64}$/.test(location.hash)) location.reload();
});
let items = [],
    runningOnly = false,
    editing = null,
    logging = null,
    refreshPromise = null,
    loaded = false;
const actionsPending = new Map();
let notification = "";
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
    notification = t || "";
    showProgress();
}
function showProgress() {
    const progress = items.filter(p => p.state === "starting" || p.state === "stopping")
        .map(p => (p.state === "starting" ? L("กำลังเริ่ม ", "Starting ") : L("กำลังหยุด ", "Stopping ")) + p.name);
    const text = notification || progress.join(" · ");
    if ($("message").textContent !== text) $("message").textContent = text;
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
    if (r.status === 401) {
        loaded = false;
        items = [];
        token = "";
        try { sessionStorage.removeItem("jsampp.portal"); } catch {}
        for (const id of ["total","running","services"]) $(id).textContent = "—";
        showAuthorizationHint();
        throw Error(L("เซสชัน Portal หมดอายุหรือยังไม่ได้ยืนยันสิทธิ์", "Portal session expired or not authorized"));
    }
    if (!r.ok)
        throw Error(d.error || L("คำขอล้มเหลว", "Request failed"));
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
let sharing = null, networks = [], selectedSite = null;
let sharedSites = [], multipleSites = false, reservedPorts = [], hostingBusy = false;
let preferredSite = null, lastSiteList = "";
const previousPorts = new Map();
const unavailable = site => site.paused || site.suspended || site.allPaused || site.recovering;
function chooseSite(id, scroll = false) {
    const site = sharedSites.find(x => x.id === id);
    if (!site || hostingBusy) return;
    preferredSite = id;
    sharing = site;
    showSharing();
    if (scroll) $("shared-site").scrollIntoView({ block: "nearest" });
}
function renderHosting() {
    const grouped = multipleSites && (sharedSites.length > 1 || sharing.allPaused);
    $("hosting-header").hidden = !grouped;
    $("hosting-sites").hidden = !grouped;
    $("share-toggle").hidden = !multipleSites;
    $("hosting-hint").hidden = !multipleSites;
    if (!multipleSites) return;
    const count = sharedSites.filter(site => !unavailable(site)).length;
    $("hosting-count").textContent = L("เปิดให้เข้าชม ", "Online ") + count + " / " + sharedSites.length;
    $("hosting-toggle").textContent = sharing.allPaused ? L("ยกเลิกพักทั้งหมด", "Resume group") : L("พักทั้งหมด", "Pause all");
    $("share-toggle").textContent = sharing.suspended ? L("เปิดให้เข้าชมต่อ", "Resume site") : L("พักการเข้าชม", "Pause site");
    $("share-toggle").disabled = hostingBusy || sharing.allPaused || sharing.paused || sharing.recovering;
    $("hosting-close").disabled = $("hosting-toggle").disabled = $("unshare").disabled = hostingBusy;
    // Preserve keyboard focus while the Portal polls unchanged shares.
    const key = JSON.stringify([sharedSites, sharing.session, window.__lang, hostingBusy]);
    if (lastSiteList === key) return;
    lastSiteList = key;
    $("hosting-sites").replaceChildren(...sharedSites.map(site => {
        const state = unavailable(site) ? L("พัก", "Paused") : L("เปิด", "Live");
        const label = site.id + " · :" + new URL(site.url).port;
        const tab = button("", () => chooseSite(site.id));
        tab.append(node("span", undefined, "dot " + (unavailable(site) ? "starting" : "good")),
            node("span", label + (site.internet?.state === "ready" ? " · HTTPS" : "")));
        tab.setAttribute("aria-label", label + " · " + state);
        tab.setAttribute("aria-pressed", String(site.session === sharing.session));
        tab.disabled = hostingBusy;
        return tab;
    }));
}
async function hostingAction(action) {
    if (hostingBusy || !sharing) return;
    if (action === "close" && !confirm(L(
        "หยุดแชร์ทุกเว็บไซต์และปิดลิงก์อินเทอร์เน็ตทั้งหมดหรือไม่? โปรเจกต์จะยังทำงานในเครื่อง",
        "Stop sharing all sites and close their public links? Local projects will keep running."))) return;
    const target = sharing;
    hostingBusy = true;
    renderHosting();
    try {
        if (action === "toggle") {
            await api("share-pause", { id: target.id, session: target.session, suspended: !target.suspended });
        } else {
            await api("sharing-group", { action, sessions: sharedSites.map(x => x.session), confirm: true });
        }
        notice("");
    } catch (e) { notice(e.message); }
    finally {
        if (refreshPromise) await refreshPromise;
        await refresh();
        hostingBusy = false;
        showSharing();
    }
}
$("share-toggle").addEventListener("click", () => hostingAction("toggle"));
$("hosting-toggle").addEventListener("click", () => hostingAction(sharing?.allPaused ? "resume" : "pause"));
$("hosting-close").addEventListener("click", () => hostingAction("close"));
function networkLabel(item) {
    const labels = {
        local: L("เฉพาะเครื่องนี้", "This computer only"),
        virtual: L("เครือข่ายเสมือน", "Virtual network"),
        link: L("ลิงก์ภายใน", "Link-local"),
        other: L("เครือข่ายอื่น", "Other network"),
    };
    const primary = item.kind === "lan" && item.address === networks[0]?.address;
    return [item.address, item.name, primary ? L("แนะนำ", "Suggested") : labels[item.kind]]
        .filter(Boolean).join(" · ");
}
function networkHint(element, address) {
    const item = networks.find(x => x.address === address);
    const lan = networks.find(x => x.kind === "lan");
    const advice = lan ? L(" สำหรับมือถือในวงเดียวกัน ลองเลือก ", " For a phone on the same network, try ") +
        lan.address + " (" + lan.name + ")" : "";
    const messages = {
        lan: L("ใช้ลิงก์นี้ในวงเดียวกัน หรือผ่าน VPN ที่ตั้งเส้นทางไว้ หากใช้เน็ตมือถือดูที่ VPN และ Public IP",
            "Use this link on the LAN or over a configured VPN. For mobile data, see VPN & Public IP."),
        local: L("เปิดได้เฉพาะเครื่องนี้หรือใช้กับ Reverse Proxy ในเครื่อง", "For this computer or a local reverse proxy only.") + advice,
        virtual: L("เป็นเครือข่ายเสมือน มือถือที่ต่อ Wi-Fi ปกติอาจเข้าไม่ได้", "Virtual network. Phones on Wi-Fi may not reach it.") + advice,
        link: L("IP นี้ใช้ได้เฉพาะลิงก์ภายใน", "This is a link-local address.") + advice,
        other: L("ตรวจสอบเครือข่ายก่อนแชร์ ที่อยู่นี้อาจเข้าถึงได้จากภายนอก", "Check before sharing. This address may be externally reachable."),
        unknown: L("ตรวจว่าเป็น IP ของ Wi-Fi หรือ Ethernet เปิด JSAMPP ใหม่เพื่อดูชื่ออะแดปเตอร์", "Check your Wi-Fi or Ethernet address. Restart JSAMPP to see adapter names."),
    };
    const text = item ? [item.name, messages[item.kind]].filter(Boolean).join(" · ")
        : L("ไม่พบ IP นี้แล้ว ให้กดหยุดแชร์เว็บนี้แล้วแชร์ใหม่", "Address no longer available. Stop sharing and select a new address.") + advice;
    if (element.textContent !== text) element.textContent = text;
    element.classList.toggle("warning", !item || ["virtual", "link", "other"].includes(item.kind));
}
$("share-host").addEventListener("change", () => networkHint($("share-network"), $("share-host").value));
function showSharing() {
    $("shared-site").hidden = !sharing;
    if ($("routes").open) refreshRoutes();
    showInternet();
    if (!sharing) { lastSiteList = ""; return; }
    renderHosting();
    $("shared-state").textContent = sharing.paused ? L("กำลังอัปเดต", "Maintenance")
        : sharing.allPaused ? L("พักทั้งหมด", "Group paused")
        : sharing.suspended ? L("พักการเข้าชม", "Paused")
        : sharing.recovering ? L("รอเริ่มบริการใหม่", "Recovering") : L("เปิดให้เข้าชม", "Live");
    $("shared-state").classList.toggle("waiting", !!unavailable(sharing));
    $("shared-name").textContent = sharing.id;
    if (unavailable(sharing)) {
        $("shared-url").removeAttribute("href");
        $("shared-url").setAttribute("aria-disabled", "true");
    } else {
        $("shared-url").removeAttribute?.("aria-disabled");
        $("shared-url").href = sharing.url;
    }
    $("shared-url").textContent = sharing.url;
    networkHint($("shared-network"), new URL(sharing.url).hostname);
}
// All WAN calculations stay in the browser. Never fetch the entered address.
function wanType(ip) {
    const parts = ip.split(".");
    if (parts.length !== 4 || parts.some(x => !/^(0|[1-9]\d{0,2})$/.test(x) || Number(x) > 255))
        return "invalid";
    const [a,b,c] = parts.map(Number);
    if (a === 100 && b >= 64 && b <= 127) return "shared";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
    if (a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
        (a === 192 && ((b === 0 && [0,2].includes(c)) || (b === 88 && c === 99))) ||
        (a === 198 && ([18,19].includes(b) || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113)) return "reserved";
    return "candidate";
}
let routeTarget = null;
function refreshRoutes() {
    const current = sharing && sharing.id === routeTarget?.id && sharing.url === routeTarget.url
        && sharing.session === routeTarget.session;
    const lan = current && networks.some(n => n.kind === "lan" && n.address === routeTarget.ip);
    $("routes-unavailable").hidden = !!lan;
    $("routes-setup").hidden = !lan;
    if (!lan) {
        $("routes-unavailable").textContent = current
            ? L("เลือกแชร์ผ่าน IP ของ Wi-Fi หรือ Ethernet ก่อน หากไม่เห็นชื่ออะแดปเตอร์ ให้เปิด JSAMPP ใหม่",
                "Share on a Wi-Fi or Ethernet LAN address first. Restart JSAMPP if adapter names are missing.")
            : L("การแชร์เปลี่ยนแล้ว ปิดหน้านี้แล้วเลือกเว็บอีกครั้ง", "Sharing changed. Close this window and select the site again.");
        return;
    }
    const adapter = networks.find(n => /tailscale/i.test(n.name));
    $("vpn-adapter").textContent = adapter
        ? L("พบอะแดปเตอร์ Tailscale แต่ยังไม่ยืนยันการอนุมัติเส้นทาง", "Tailscale adapter detected. Route approval is unverified.")
        : L("ยังไม่พบอะแดปเตอร์ Tailscale ที่มี IPv4 บนเครื่องนี้", "No active Tailscale IPv4 adapter detected on this computer.");
}
function previewForwarding() {
    const wan = $("route-wan").value.trim(), rawPort = $("route-port").value;
    const secure = $("route-protocol").value === "https";
    const { ip, port } = routeTarget;
    const external = Number(rawPort);
    const messages = {
        invalid: L("กรอก IPv4 สี่ชุด เช่น ตัวเลขที่แสดงในช่อง WAN IPv4", "Enter a dotted IPv4 address from the router."),
        shared: L("เป็นช่วง IP ร่วมของผู้ให้บริการ อาจติด CGNAT สอบถาม Public IPv4 จากผู้ให้บริการ หรือใช้ VPN หรือ Cloudflare",
            "This shared range suggests CGNAT. Ask your ISP for a public IPv4 or use VPN or Cloudflare."),
        private: L("เป็น IP ภายใน อาจมีเราเตอร์อีกชั้นหรือ NAT ของผู้ให้บริการ ส่งต่อพอร์ตที่เราเตอร์นี้อย่างเดียวอาจไม่พอ",
            "Private IP. There may be another router or upstream NAT. Forwarding here alone may not work."),
        reserved: L("เป็นช่วง IP พิเศษที่ไม่เหมาะสำหรับ WAN สาธารณะ", "This special address range is unsuitable for a public WAN."),
    };
    const problem = !wan ? "" : messages[wanType(wan)] ||
        (!/^\d+$/.test(rawPort) || external < 1 || external > 65535
            ? L("ระบุพอร์ตภายนอก 1–65535", "Choose an external port from 1 to 65535.")
            : !secure && external === 443
                ? L("พอร์ต 443 ควรใช้กับ HTTPS เลือก HTTPS หรือเปลี่ยนพอร์ต", "Use HTTPS for port 443 or choose a different port.") : "");
    $("route-status").textContent = problem;
    $("route-status").classList.toggle("danger", !!problem);
    $("route-result").hidden = !wan || !!problem;
    $("route-url").textContent = "";
    $("route-rule").textContent = "";
    $("route-feedback").textContent = "";
    if (!wan || problem) return;
    const internal = secure ? 443 : port;
    $("route-rule").textContent = "TCP   " + wan + ":" + external + " → " + ip + ":" + internal;
    $("route-url").textContent = (secure ? "https://" : "http://") + wan +
        (external === (secure ? 443 : 80) ? "" : ":" + external) + "/";
    $("route-guidance").textContent = secure
        ? L("ต้องมี Reverse Proxy ที่รับ HTTPS พอร์ต 443 พร้อมใบรับรองที่ใช้กับ Public IP นี้ได้ แล้วส่งต่อไปยัง ",
            "Requires a reverse proxy on port 443 with a certificate valid for this public IP, forwarding to ") + routeTarget.url
        : L("HTTP ไม่เข้ารหัส เปิดเฉพาะเนื้อหาทดสอบที่เผยแพร่ได้ ห้ามใช้รหัสผ่านหรือข้อมูลส่วนตัว",
            "HTTP is unencrypted. Only share public test content. Do not use passwords or personal data.");
    $("route-guidance").classList.toggle("danger", !secure);
}
$("routes-open").addEventListener("click", () => {
    if (!sharing) return;
    const url = new URL(sharing.url);
    const ip = url.hostname, port = Number(url.port);
    routeTarget = { id: sharing.id, session: sharing.session, url: sharing.url, ip, port };
    $("routes-source").textContent = sharing.id + " · " + sharing.url;
    $("vpn-command").textContent = "tailscale set --advertise-routes=" + ip + "/32";
    $("vpn-approve").textContent = L("อนุมัติเส้นทาง ", "Approve ") + ip + "/32" +
        L(" ใน Machines จำกัดสิทธิ์ให้เฉพาะผู้ใช้ที่ต้องการและ TCP พอร์ต ", " in Machines. Limit access to intended users on TCP port ") +
        port + L(" แล้วเปิด VPN บนมือถือเพื่อใช้ลิงก์ด้านล่าง", ". Connect the phone to the VPN and use the link below.");
    $("vpn-url").textContent = sharing.url;
    $("route-protocol").value = "https";
    $("route-port").value = "443";
    $("route-wan").value = "";
    refreshRoutes();
    previewForwarding();
    $("routes").showModal();
});
$("routes").addEventListener("close", () => {
    routeTarget = null;
    $("route-wan").value = "";
    $("route-rule").textContent = "";
    $("route-url").textContent = "";
});
$("route-protocol").addEventListener("change", () => {
    $("route-port").value = $("route-protocol").value === "https" ? "443" : String(routeTarget.port);
    previewForwarding();
});
for (const id of ["route-port","route-wan"]) $(id).addEventListener("input", previewForwarding);
for (const [buttonId, source] of [["vpn-copy","vpn-command"],["vpn-url-copy","vpn-url"],["route-copy","route-url"]]) {
    $(buttonId).addEventListener("click", async () => {
        if ($("routes-setup").hidden || !$(source).textContent) return;
        try {
            await navigator.clipboard.writeText($(source).textContent);
            $("route-feedback").textContent = L("คัดลอกแล้ว", "Copied");
        } catch {
            const range = document.createRange();
            range.selectNodeContents($(source));
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
            $("route-feedback").textContent = L("กด Ctrl+C เพื่อคัดลอก", "Press Ctrl+C to copy.");
        }
    });
}
let internetPending = false, internetSelection = null;
function showInternet() {
    const info = sharing?.internet;
    $("internet-panel").hidden = !sharing;
    if (!sharing) return;
    const ready = info?.state === "ready";
    const active = ready || info?.state === "starting";
    const link = $("internet-url");
    link.hidden = !ready;
    if (ready) {
        link.href = info.url;
        link.textContent = info.url;
    } else if (link.href) {
        link.removeAttribute("href");
        link.textContent = "";
    }
    $("internet-copy").hidden = !ready;
    $("internet-open").hidden = !info || active;
    $("internet-open").disabled = internetPending || !!unavailable(sharing);
    $("internet-stop").hidden = !active;
    $("internet-stop").disabled = internetPending;
    const messages = {
        off: L("สร้างลิงก์ HTTPS ชั่วคราวสำหรับคนละวง Wi-Fi หรือเน็ตมือถือ",
            "Create a temporary HTTPS link for other networks or mobile data."),
        starting: L("กำลังเชื่อมต่อ Cloudflare… รอได้สูงสุด 60 วินาที", "Connecting to Cloudflare… Allow up to 60 seconds."),
        ready: L("ลิงก์ชั่วคราวนี้เป็นสาธารณะ ปิดลิงก์เมื่อใช้เสร็จ", "Public temporary link. Stop it when finished."),
        error: L("เชื่อมต่อ Cloudflare ไม่สำเร็จ ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง",
            "Could not connect to Cloudflare. Check your Internet connection and retry."),
        missing: L("ไม่พบ cloudflared โปรดติดตั้ง Cloudflare Tunnel แล้วลองอีกครั้ง",
            "cloudflared not found. Install Cloudflare Tunnel and retry."),
        disconnected: L("การเชื่อมต่อ Cloudflare สิ้นสุดแล้ว กดแชร์อีกครั้งเพื่อสร้างลิงก์ใหม่",
            "Cloudflare disconnected. Share again to create a new link."),
        timeout: L("หมดเวลารอ Cloudflare ตรวจเครือข่ายแล้วลองใหม่", "Cloudflare timed out. Check the network and retry."),
    };
    const status = $("internet-status");
    status.classList.toggle("warning", info?.state === "error");
    status.textContent = ready && unavailable(sharing)
        ? L("ลิงก์ยังอยู่ แต่เว็บพักการเข้าชมชั่วคราว", "Link retained. Site temporarily unavailable.")
        : info ? messages[info.error] || messages[info.state]
        : L("ปิดและเปิด JSAMPP ใหม่เพื่อใช้ลิงก์อินเทอร์เน็ต", "Restart JSAMPP to enable Internet links.");
}
async function updateInternet(target, enable) {
    if (internetPending || !target) return;
    internetPending = true;
    showInternet();
    try {
        await api("internet", { id: target.id, session: target.session, enable, confirmPublic: enable });
        notice("");
        if (refreshPromise) await refreshPromise;
        await refresh();
    } catch (e) { notice(e.message); }
    finally { internetPending = false; showInternet(); }
}
$("internet-open").addEventListener("click", () => {
    if (!sharing?.internet) return;
    internetSelection = { id: sharing.id, session: sharing.session };
    $("internet-name").textContent = sharing.id;
    $("internet-confirm").showModal();
});
$("internet-submit").addEventListener("click", () => {
    $("internet-confirm").close();
    updateInternet(internetSelection, true);
    internetSelection = null;
});
$("internet-stop").addEventListener("click", () => updateInternet(sharing, false));
$("internet-copy").addEventListener("click", async () => {
    const url = sharing?.internet?.url;
    if (!url) return;
    try {
        await navigator.clipboard.writeText(url);
        notice(L("คัดลอกลิงก์ HTTPS แล้ว", "HTTPS link copied."));
    } catch {
        const range = document.createRange();
        range.selectNodeContents($("internet-url"));
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        notice(L("กด Ctrl+C เพื่อคัดลอกลิงก์", "Press Ctrl+C to copy the link."));
    }
});
function openShare(p) {
    selectedSite = p.id;
    $("share-name").textContent = p.name;
    const used = new Set([...reservedPorts, ...sharedSites.map(x => Number(new URL(x.url).port)),
        ...items.flatMap(x => x.config.services?.map(s => s.port) || [])]);
    for (const [id, port] of previousPorts) if (id !== p.id) used.add(port);
    const saved = previousPorts.get(p.id);
    let proposed = saved && !used.has(saved) ? saved : 8088;
    while (used.has(proposed) && proposed < 65535) proposed++;
    $("share-port").value = String(proposed);
    const select = $("share-host");
    const choices = networks.map(item => new Option(networkLabel(item), item.address));
    // Older running panels only provide IP strings, with no interface information.
    if (networks.some(item => item.kind === "unknown"))
        choices.unshift(new Option(L("เลือก IP ของ Wi-Fi", "Select the Wi-Fi address"), ""));
    select.replaceChildren(...choices);
    if (select.value) networkHint($("share-network"), select.value);
    else {
        $("share-network").classList.remove("warning");
        $("share-network").textContent = L("เปิด JSAMPP ใหม่เพื่อดูชื่ออะแดปเตอร์และ IP ที่แนะนำ",
            "Restart JSAMPP to see adapter names and the suggested IP.");
    }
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
    if (hostingBusy || (!open && !sharing)) return;
    const target = sharing;
    const id = open ? selectedSite : target.id;
    const button = $(open ? "share-submit" : "unshare");
    hostingBusy = true;
    button.disabled = true;
    if (sharing) renderHosting();
    try {
        await api(open ? "share" : "unshare", open ? {
            id, host: $("share-host").value,
            port: Number($("share-port").value), confirm: true,
        } : { id, session: target.session });
        preferredSite = open ? id : null;
        if (open) $("share-site").close();
        notice(open ? "" : L("หยุดแชร์แล้ว · ", "Sharing stopped · ") + id);
        if (refreshPromise) await refreshPromise;
        await refresh();
    } catch (e) {
        if (open && $("share-site").open) $("share-error").textContent = e.message;
        else notice(e.message);
    } finally {
        hostingBusy = false;
        button.disabled = false;
        showSharing();
    }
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
            multipleSites = Array.isArray(d.sharedSites);
            sharedSites = d.sharedSites || (d.sharing ? [d.sharing] : []);
            for (const site of sharedSites) previousPorts.set(site.id, Number(new URL(site.url).port));
            sharing = sharedSites.find(site => site.id === preferredSite) || sharedSites[0] || null;
            preferredSite = sharing?.id || null;
            reservedPorts = d.reservedPorts || [];
            networks = d.shareInterfaces || (d.shareHosts || []).map(address => ({
                address, kind: address === "127.0.0.1" ? "local" : "unknown",
            }));
            showSharing();
            loaded = true;
            render();
            if (logging) {
                const p = items.find((x) => x.id === logging);
                if (p) drawLogs(p);
            }
        } catch (e) {
            notice(e.message);
            if (!loaded && !token) showAuthorizationHint();
        } finally {
            refreshPromise = null;
        }
    })();
    return refreshPromise;
}
function serviceSummary(p) {
    const box = node("section", undefined, "service-summary");
    const policy = p.servicesPolicy;
    const manage = button(L("ดูแลบริการ", "Manage services"), () => editServices(p), "button manage-service");
    manage.dataset.focus = p.id + "-services";
    manage.disabled = !!p.retryAt || p.cleaning || actionsPending.has(p.id);
    const summary = node("div", undefined, "service-summary-head");
    const features = [];
    if (policy.restart) features.push(L("กู้คืนอัตโนมัติ", "Auto restart"));
    if (policy.startup !== "off") features.push(L("เริ่มอัตโนมัติ", "Auto start"));
    if (policy.memoryMB) features.push("RAM ≤ " + policy.memoryMB + " MB");
    summary.append(node("span", features.join(" · ") || L("บริการ Node.js", "Node services")), manage);
    box.append(summary);
    if (p.since) {
        const stats = node("div", undefined, "service-stats");
        const minutes = Math.floor(Math.max(0, Date.now() - p.since) / 60000);
        const uptime = Math.floor(minutes / 60) + "h " + minutes % 60 + "m";
        const cpu = p.metrics?.cpu == null ? "—" : p.metrics.cpu.toFixed(1) + "%";
        const ram = p.metrics ? Math.round(p.metrics.bytes / 1048576) + " MB" : "—";
        for (const [key, value] of [["CPU", cpu], ["RAM", ram], [L("เวลาทำงาน", "Uptime"), uptime]]) {
            const cell = node("div");
            cell.append(node("small", key), node("strong", value));
            stats.append(cell);
        }
        box.append(stats);
        if (p.metricsUnavailable)
            box.append(node("div", L("อ่าน CPU/RAM ไม่ได้ จึงตรวจเพดาน RAM ไม่ได้", "Metrics unavailable. RAM limit cannot be checked."), "danger"));
        if (policy.health) {
            const failed = p.health?.failures;
            const line = node("div", !p.health ? L("รอตรวจเว็บครั้งแรก", "Waiting for first check")
                : (failed ? L("ไม่ผ่าน ", "Failed ") + failed + L(" ครั้ง", " times") : L("ตอบสนอง", "Responding")) +
                    " · " + p.health.checks.map(x => x.role + " " + x.status).join(" · ") +
                    " · " + new Date(p.health.at).toLocaleTimeString(), failed ? "danger" : "health");
            box.append(line);
        }
    }
    if (p.restartCount) box.append(node("div", L("เริ่มใหม่อัตโนมัติ ", "Automatic restarts · ") + p.restartCount));
    return box;
}
function render() {
    showProgress();
    const labels = {
        running: L("กำลังทำงาน", "Running"),
        starting: L("กำลังเริ่ม", "Starting"),
        stopped: L("หยุดอยู่", "Stopped"),
        incomplete: L("ยังไม่พร้อม", "Incomplete"),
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
        const pending = actionsPending.get(p.id);
        const retryStop = p.diagnostic?.phase === "stop";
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
                (p.localKind === "empty" ? L("โฟลเดอร์ว่าง","Empty folder") :
                 p.localKind === "folder" ? L("โฟลเดอร์","Folder") : p.localKind) ||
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
        if (p.localKind) {
            if (p.url) {
                const actions = node("div", undefined, "actions");
                const link = node("a", L("เปิดเว็บไซต์", "Open website"), "button primary");
                link.href = p.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                actions.append(link);
                card.append(node("div", p.url, "service-row"), actions);
            } else {
                const hint = p.state === "incomplete"
                    ? L("ยังไม่พบไฟล์เริ่มต้น เช่น package.json, index.php หรือ index.html", "No entry point found. Check package.json, index.php or index.html.")
                    : L("กดเริ่มที่แถว " + p.localKind + " ใน Panel", "Start " + p.localKind + " in the panel.");
                card.append(node("div", hint, "hint"));
            }
            grid.append(card);
            continue;
        }
        for (const s of p.config.services || []) {
            const row = node("div", undefined, "service-row");
            const proc = p.processes.find((x) => x.role === s.role);
            row.append(
                node("span", [s.role, s.framework, proc?.phase === "run" ? proc.script : null].filter(Boolean).join(" · ")),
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
        const building = p.processes.some(x => x.phase === "build");
        const message = p.retryAt ? L("เริ่มใหม่ใน ", "Retry in ") + Math.max(0, Math.ceil((p.retryAt - Date.now()) / 1000)) + L(" วินาที", "s")
            : building && p.state === "starting" ? L("กำลังสร้างเว็บสำหรับใช้งานจริง…", "Building for production…")
            : p.state === "running" ? L("พร้อมใช้งาน", "Ready") : p.message || "";
        card.append(link, node("div", message, "project-msg"));
        if (p.diagnostic && !p.retryAt)
            card.append(node("div", p.diagnostic.hint, "diagnostic-hint"));
        if (p.servicesPolicy && !p.error && p.config.services?.length) card.append(serviceSummary(p));
        const actions = node("div", undefined, "actions");
        if (p.config.services?.length) {
            const active = retryStop || ["starting", "running", "stopping"].includes(p.state);
            let label = active ? L("หยุด", "Stop")
                : p.state === "error" ? L("ลองใหม่", "Retry") : L("เริ่ม", "Start");
            if (pending === "stop" || p.state === "stopping") label = L("กำลังหยุด…", "Stopping…");
            else if (retryStop) label = L("ลองหยุดอีกครั้ง", "Retry stop");
            else if (p.cleaning) label = L("กำลังเก็บบริการ…", "Cleaning up…");
            else if (pending === "start") label = L("กำลังเริ่ม…", "Starting…");
            else if (p.state === "starting") label = L("ยกเลิก", "Cancel");
            const b = button(
                label,
                () => action(p, active ? "stop" : "start"),
                active ? "button danger stop-project" : "primary",
            );
            b.disabled =
                actionsPending.has(p.id) ||
                p.cleaning ||
                p.state === "stopping" ||
                (!!p.error && !active);
            b.dataset.focus = p.id + "-action";
            actions.append(b);
        }
        const config = button(L("ตั้งค่า", "Settings"), () => configure(p));
        config.disabled =
            retryStop ||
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
        const hosted = sharedSites.find(site => site.id === p.id);
        if (hosted) config.disabled = true;
        actions.append(config, logs);
        if (hosted) {
            const manage = button(unavailable(hosted) ? L("จัดการ · พักอยู่", "Manage · Paused") :
                L("จัดการการแชร์", "Manage sharing"), () => chooseSite(p.id, true));
            manage.dataset.focus = p.id + "-hosting";
            actions.append(manage);
        } else if ((!sharing || multipleSites) && !p.error && p.shareMode === "ready" && ["running", "static"].includes(p.state)) {
            const share = button(L("แชร์เว็บไซต์", "Share website"), () => openShare(p));
            share.dataset.focus = p.id + "-share";
            share.disabled = !!pending || p.cleaning || !!sharing?.allPaused;
            actions.append(share);
        } else if ((!sharing || multipleSites) && !p.error && !retryStop && p.shareMode === "prepare" &&
            !["starting", "stopping"].includes(p.state)) {
            const prepare = button(pending === "prepare-share" ? L("กำลังเตรียม…", "Preparing…")
                : L("เตรียมแชร์", "Prepare to share"), () => action(p, "prepare-share"));
            prepare.dataset.focus = p.id + "-prepare";
            prepare.disabled = !!pending || p.cleaning;
            actions.append(prepare);
        } else if ((!sharing || multipleSites) && p.state === "running") {
            const hint = {
                "static-only": L("หากต้องการแชร์ Vite ให้ใช้โฟลเดอร์ dist ที่ build แล้วเป็นเว็บสแตติก",
                    "To share Vite, use the built dist folder as a static site."),
                "missing-start": L("หากต้องการแชร์ ให้เพิ่มสคริปต์ start สำหรับใช้งานจริงใน package.json ของทุกบริการ",
                    "To share, add a production start script to each service’s package.json."),
                "missing-build": L("หากต้องการแชร์ Next.js ให้เพิ่มสคริปต์ build ใน package.json",
                    "To share Next.js, add a build script to package.json."),
            }[p.shareMode];
            if (hint) card.append(node("div", hint, "diagnostic-hint"));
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
                retryStop ||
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
    if (verb === "prepare-share") {
        const restart = p.state === "running" ? L("หยุดบริการเดิมของโปรเจกต์นี้ก่อน แล้ว", "Stop this project first, then ") : "";
        const build = p.config.services.some(s => s.framework === "Next.js")
            ? L("รัน npm run build สำหรับ Next.js แล้ว", "run npm run build for Next.js and ") : "";
        if (!confirm(p.name + "\n\n" + restart + build +
            L("รัน npm start ทุกบริการเพื่อเตรียมแชร์ใช่ไหม? อาจมีการติดตั้ง dependencies ให้ยืนยันเฉพาะโค้ดที่เชื่อถือได้\n\nเว็บจะยังไม่เปิดให้ผู้อื่นเข้าชมจนกว่าคุณจะกดแชร์เว็บไซต์",
              "run npm start for all services? Dependencies may be installed. Only proceed if you trust this code.\n\nThe site stays local until you select Share website."))) return;
    }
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
    actionsPending.set(p.id, verb);
    notice("");
    render();
    try {
        await api(verb, { id: p.id, trust: verb === "start" || verb === "prepare-share" });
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
let serviceEditor;
function editServices(p) {
    const fields = $("service-fields"), policy = p.servicesPolicy;
    fields.replaceChildren();
    $("service-error").textContent = "";
    $("service-name").textContent = p.name;
    const hint = text => fields.append(node("p", text, "hint"));
    const restart = check(fields, L("เริ่มใหม่อัตโนมัติเมื่อบริการล่ม", "Restart after a crash"), policy.restart);
    hint(L("ลองไม่เกิน 3 ครั้งใน 10 นาที หากกำลังแชร์จะใช้ที่อยู่เดิมเมื่อกู้คืนสำเร็จ การกดหยุดจะยกเลิกการกู้คืน",
        "Up to 3 retries in 10 minutes. An active share resumes at the same address. Stop cancels recovery."));
    const health = check(fields, L("ตรวจทุกบริการทุก 30 วินาที", "Check each service every 30 seconds"), policy.health);
    const route = field(fields, L("เส้นทางตรวจ HTTP (ไม่บังคับ)", "HTTP check path (optional)"), policy.route);
    route.placeholder = "/health";
    route.disabled = !health.checked;
    health.addEventListener("change", () => route.disabled = !health.checked);
    hint(L("เว้นว่างเพื่อใช้ HEAD / (200–499) หรือระบุเส้นทาง GET (200–399) หากตรวจไม่ผ่าน 3 ครั้งติดกันจะเริ่มใหม่เมื่อเปิดการกู้คืน",
        "Blank uses HEAD / (200–499). A custom path uses GET (200–399). Three consecutive failures trigger recovery if enabled."));
    const memory = field(fields, L("ขีดจำกัด RAM รวม (MB) · 0 คือไม่จำกัด", "Total RAM limit (MB) · 0 for unlimited"), policy.memoryMB, "number");
    memory.min = 0;
    memory.max = 1048576;
    memory.required = true;
    hint(L("ตรวจทุก 15 วินาที หากเกินสองครั้งติดกันจะหยุดโปรเจกต์ หรือเริ่มใหม่เมื่อเปิดการกู้คืน",
        "Checked every 15 seconds. Two consecutive readings above the limit stop the project or restart it if recovery is enabled."));
    const label = node("label", undefined, "field"), startup = node("select");
    startup.add(new Option(L("ไม่เริ่มอัตโนมัติ", "Off"), "off"));
    startup.add(new Option(L("ใช้สคริปต์ที่ตั้งไว้", "Use configured scripts"), "normal"));
    if (p.canPrepare || policy.startup === "production")
        startup.add(new Option("Production · build + start", "production"));
    startup.value = policy.startup;
    label.append(node("span", L("เมื่อ Web Server เริ่มทำงาน", "When the web server starts")), startup);
    fields.append(label);
    hint(L("เปิดพร้อม Windows ได้ใน JSAMPP → ตั้งค่า → การทำงานต่อเนื่อง การเปิดใหม่จะไม่แชร์ออกเครือข่ายเอง",
        "For startup at sign-in, open JSAMPP → Settings → Continuous operation. Network sharing stays off on launch."));
    serviceEditor = { id: p.id, restart, health, route, memory, startup };
    $("service-dialog").showModal();
}
$("service-form").addEventListener("submit", async event => {
    event.preventDefault();
    const x = serviceEditor;
    if (!x || $("service-save").disabled) return;
    const policy = { restart: x.restart.checked, health: x.health.checked, route: x.route.value.trim(),
        memoryMB: Number(x.memory.value), startup: x.startup.value };
    const trust = policy.startup !== "off";
    if (trust && !confirm(x.id + "\n" + L("อนุญาตให้ติดตั้ง dependencies และรันโค้ดของโปรเจกต์นี้ด้วยสิทธิ์ของคุณทุกครั้งที่ Web Server เริ่มทำงานหรือไม่? เลือกเฉพาะโฟลเดอร์ที่เชื่อถือได้",
        "Allow dependencies and project code to run with your permissions every time the web server starts? Only approve a trusted folder."))) return;
    $("service-save").disabled = true;
    try {
        await api("services", { id: x.id, policy, trust });
        $("service-dialog").close();
        if (refreshPromise) await refreshPromise;
        await refresh();
    } catch (e) { $("service-error").textContent = e.message; }
    finally { $("service-save").disabled = false; }
});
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
