// สร้างไฟล์ธีมทั้งหมดจากตารางสีชุดเดียว (รัน: node scripts/gen-themes.js)
//   renderer/themes.css   renderer/skins.js   → แผงควบคุม (Electron)
//   admin/themes.css      admin/core/skins.js → DB Studio (เบราว์เซอร์)
// อยากเพิ่ม/แก้ธีม: แก้ SKINS ด้านล่างแล้วรันสคริปต์นี้ใหม่
const fs = require('fs');
const path = require('path');

const hex = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const rgba = (h, a) => { const [r, g, b] = hex(h); return `rgba(${r}, ${g}, ${b}, ${a})`; };
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)); };
const lum = (h) => { const [r, g, b] = hex(h).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
// เลือกตัวอักษรขาว/ดำบนสีเน้น โดยดูว่าแบบไหนคอนทราสต์มากกว่า
const inkOn = (bg) => { const L = lum(bg); return (1.05 / (L + .05)) >= ((L + .05) / .055) ? '#ffffff' : '#0b0f14'; };

/* ---------------------------------------------------------------------------
   นิยามธีม: แต่ละธีมมีชุดสีสำหรับโหมดสว่าง (light) และ/หรือมืด (dark)
   bg พื้นหลัง · surface การ์ด · surface2 พื้นรอง · ink ตัวอักษร · accent สีเน้น
   side แถบด้านข้าง DB Studio · log/logInk กล่องบันทึก · glass โปร่งแสง · amb สีฟุ้งพื้นหลัง
   --------------------------------------------------------------------------- */
const SKINS = [
  { id: 'macos', th: 'macOS', en: 'macOS', dth: 'ค่าเริ่มต้น สะอาดแบบแอปเปิล', den: 'Default, clean Apple look',
    meta: { light: ['#f2f2f5', '#ffffff', '#007aff'], dark: ['#1e1e20', '#2a2a2d', '#0a84ff'] } },

  { id: 'midnight', th: 'Midnight', en: 'Midnight', dth: 'น้ำเงินกรมท่าลึก สบายตาตอนกลางคืน', den: 'Deep navy, easy on the eyes',
    ambient: true,
    dark: { bg: '#0a0e1a', surface: '#121933', surface2: '#1a2244', ink: '#e8ecff', accent: '#7c9cff', accentHi: '#a3b8ff', accent2: '#b39bff', ok: '#4ade80', warn: '#fbbf24', err: '#ff6b7a', amb: ['#3b4cca', '#7a4fd6', '#1f7ac8'] } },

  { id: 'aurora', th: 'Aurora', en: 'Aurora', dth: 'กระจกฝ้า แสงเหนือเคลื่อนไหวช้าๆ', den: 'Frosted glass with drifting aurora light',
    ambient: true, glass: true,
    dark: { bg: '#060a14', surface: '#0f1a2b', surface2: '#16243a', ink: '#eef7ff', accent: '#2dd4bf', accentHi: '#6ee7d6', accent2: '#a78bfa', ok: '#5eead4', warn: '#fcd34d', err: '#fb7185', glassAlpha: .55, amb: ['#0fb7a3', '#7c5cf0', '#e0489a'] } },

  { id: 'terminal', th: 'Terminal', en: 'Terminal', dth: 'ดำสนิท เขียวนีออนสไตล์แฮกเกอร์', den: 'Pitch black with neon green',
    mono: true, scanlines: true,
    dark: { bg: '#000000', surface: '#06110c', surface2: '#0a1a13', ink: '#c9ffe9', accent: '#00ffaa', accentHi: '#5dffc8', accent2: '#00d4ff', ok: '#00ffaa', warn: '#ffd166', err: '#ff5c7a', log: '#000000', logInk: '#00ffaa', tint: '#00ffaa' } },

  { id: 'nord', th: 'Nord', en: 'Nord', dth: 'ฟ้าเทาเย็นตา สงบ นิ่ง', den: 'Calm arctic blues',
    light: { bg: '#dfe4ee', surface: '#f2f4f9', surface2: '#e7ebf3', ink: '#2e3440', accent: '#5e81ac', accentHi: '#81a1c1', ok: '#4f8a5b', warn: '#b58a1f', err: '#bf4a58' },
    dark: { bg: '#2e3440', surface: '#3b4252', surface2: '#434c5e', ink: '#eceff4', accent: '#88c0d0', accentHi: '#a9d4df', ok: '#a3be8c', warn: '#ebcb8b', err: '#d8707c' } },

  { id: 'dracula', th: 'Dracula', en: 'Dracula', dth: 'ม่วงชมพู ธีมสุดฮิตของสายโค้ด', den: 'The classic coder purple',
    dark: { bg: '#282a36', surface: '#343746', surface2: '#3d4052', ink: '#f8f8f2', accent: '#bd93f9', accentHi: '#d6b8ff', accent2: '#ff79c6', ok: '#50fa7b', warn: '#f1fa8c', err: '#ff5555' } },

  { id: 'sunset', th: 'Sunset', en: 'Sunset', dth: 'ส้มชมพูอบอุ่น พร้อมแสงฟุ้ง', den: 'Warm peach and pink glow',
    ambient: true, glass: true,
    light: { bg: '#fff3ea', surface: '#ffffff', surface2: '#fff8f3', ink: '#3b1f2b', accent: '#f0552d', accentHi: '#ff8a5c', accent2: '#ff3d81', ok: '#2f9e57', warn: '#c27a0a', err: '#d6264a', glassAlpha: .66, amb: ['#ffb27a', '#ff7aa8', '#ffd36e'] },
    dark: { bg: '#1c0f1a', surface: '#2c1828', surface2: '#3a2035', ink: '#ffeee6', accent: '#ff8a5c', accentHi: '#ffad8a', accent2: '#ff5c8a', ok: '#6ee7a0', warn: '#ffc069', err: '#ff6b81', glassAlpha: .6, amb: ['#c2410c', '#be185d', '#b45309'] } },

  { id: 'paper', th: 'Paper (คอนทราสต์สูง)', en: 'Paper (High contrast)', dth: 'ขาว-ดำคมชัด อ่านง่ายที่สุด', den: 'Crisp black on white, max legibility',
    crisp: true,
    light: { bg: '#f7f6f1', surface: '#ffffff', surface2: '#efede5', ink: '#111111', accent: '#0b4fd6', accentHi: '#2f6df0', ok: '#146c2e', warn: '#8a5300', err: '#b3001b', strong: true } },
];

/* ---------- แปลงชุดสี → โทเคนของแผงควบคุม (renderer) ---------- */
function panelTokens(p, dark) {
  const sa = p.glassAlpha;
  const surface = sa ? rgba(p.surface, sa) : p.surface;
  const surface2 = sa ? rgba(p.surface2, Math.min(1, sa + .1)) : p.surface2;
  const logBg = p.log || (dark ? mix(p.bg, '#000000', .4) : '#1c1c1e');
  return {
    '--bg': p.bg, '--bar': rgba(p.bg, .72),
    '--surface': surface, '--surface-2': surface2,
    '--hover': rgba(p.ink, dark ? .06 : .04), '--ink': p.ink,
    '--muted': rgba(p.ink, p.strong ? .72 : .6),
    '--sep': rgba(p.ink, p.strong ? .4 : dark ? .16 : .13),
    '--fill': rgba(p.ink, dark ? .13 : .08), '--fill-strong': rgba(p.ink, dark ? .22 : .16),
    '--field': dark ? mix(p.bg, '#000000', .25) : (p.strong ? '#ffffff' : mix(p.surface, '#ffffff', .6)),
    '--field-border': rgba(p.ink, p.strong ? .55 : .22),
    '--bezel': dark ? mix(p.surface2, p.ink, .1) : p.surface,
    '--bezel-border': rgba(p.ink, p.strong ? .55 : dark ? .16 : .2),
    '--seg-thumb': dark ? mix(p.surface2, p.ink, .22) : p.surface,
    '--card-shadow': p.strong ? `0 0 0 1px ${rgba(p.ink, .75)}` : `0 0 0 .5px ${rgba(p.ink, dark ? .12 : .1)}, 0 1px 3px rgba(0, 0, 0, ${dark ? .35 : .06})`,
    '--sheet-shadow': `0 0 0 .5px ${rgba(p.ink, .2)}, 0 30px 80px rgba(0, 0, 0, ${dark ? .6 : .28})`,
    '--ok': p.ok, '--warn': p.warn, '--err': p.err, '--err-bg': rgba(p.err, .14),
    '--log-bg': logBg, '--log-head': mix(logBg, '#ffffff', .07), '--log-ink': p.logInk || '#e5e5ea',
  };
}
const accentTokens = (p) => ({
  '--accent': p.accent, '--accent-hi': p.accentHi || mix(p.accent, '#ffffff', .25), '--accent-ink': inkOn(p.accent),
  '--accent-ring': rgba(p.accent, .38), '--accent-tint': rgba(p.accent, p.tint ? .1 : .13),
});

/* ---------- แปลงชุดสี → โทเคนของ DB Studio (admin) ---------- */
function adminTokens(p, dark) {
  const sa = p.glassAlpha;
  const panel = sa ? rgba(p.surface, Math.min(1, sa + .2)) : p.surface;
  const side = mix(p.bg, p.surface2, .55);
  const a2 = p.accent2 || p.accent;
  return {
    '--bg': p.bg,
    '--bg-grad': p.ambient ? `radial-gradient(900px 520px at 8% -8%, ${rgba(p.accent, dark ? .2 : .16)}, transparent 62%), radial-gradient(760px 520px at 100% 0%, ${rgba(a2, dark ? .16 : .13)}, transparent 62%)` : 'none',
    '--panel': panel, '--panel-alt': sa ? rgba(p.surface2, .8) : p.surface2,
    '--line': rgba(p.ink, p.strong ? .5 : dark ? .14 : .15), '--line-soft': rgba(p.ink, p.strong ? .3 : dark ? .08 : .09),
    '--ink': p.ink, '--muted': rgba(p.ink, p.strong ? .72 : .6),
    '--th': p.surface2, '--hover': rgba(p.ink, dark ? .06 : .045),
    '--fill': rgba(p.ink, dark ? .13 : .08), '--fill-strong': rgba(p.ink, dark ? .22 : .16),
    '--field': dark ? mix(p.bg, '#000000', .25) : (p.strong ? '#ffffff' : mix(p.surface, '#ffffff', .6)),
    '--field-border': rgba(p.ink, p.strong ? .55 : .22),
    '--bezel': dark ? mix(p.surface2, p.ink, .1) : p.surface,
    '--bezel-border': rgba(p.ink, p.strong ? .55 : dark ? .16 : .2),
    '--thumb': dark ? mix(p.surface2, p.ink, .22) : p.surface,
    '--side': side, '--side-grad': `linear-gradient(180deg, ${side}, ${mix(side, p.bg, .55)})`,
    '--side-ink': p.ink, '--side-muted': rgba(p.ink, .55), '--side-hover': rgba(p.ink, .08),
    '--ok': p.ok, '--ok-soft': rgba(p.ok, .15), '--warn': p.warn, '--warn-soft': rgba(p.warn, .16),
    '--err': p.err, '--err-soft': rgba(p.err, .14),
    '--js': p.accent, '--accent-2': a2,
    '--shadow': p.strong ? `0 0 0 1px ${rgba(p.ink, .6)}` : `0 0 0 .5px ${rgba(p.ink, dark ? .1 : .09)}, 0 4px 18px rgba(0, 0, 0, ${dark ? .32 : .06})`,
    '--card-shadow': p.strong ? `0 0 0 1px ${rgba(p.ink, .75)}` : `0 0 0 .5px ${rgba(p.ink, dark ? .12 : .1)}, 0 1px 3px rgba(0, 0, 0, ${dark ? .35 : .06})`,
    '--sheet-shadow': `0 0 0 .5px ${rgba(p.ink, .2)}, 0 30px 80px rgba(0, 0, 0, ${dark ? .65 : .3})`,
  };
}
const adminAccent = (p) => ({
  '--accent': p.accent, '--accent-hi': p.accentHi || mix(p.accent, '#ffffff', .25), '--accent-ink': inkOn(p.accent),
  '--accent-soft': rgba(p.accent, .16), '--accent-ring': rgba(p.accent, .4),
});

const decl = (o, ind = '  ') => Object.entries(o).map(([k, v]) => `${ind}${k}: ${v};`).join('\n');

function build(kind) {
  const isPanel = kind === 'panel';
  const root = isPanel ? ':root' : 'html';
  let css = `/* สร้างอัตโนมัติด้วย scripts/gen-themes.js — อย่าแก้ไฟล์นี้ตรงๆ แก้ที่ตารางสีในสคริปต์แล้วรันใหม่ */\n`;
  for (const s of SKINS) {
    if (s.id === 'macos') continue;
    for (const mode of ['light', 'dark']) {
      const p0 = s[mode]; if (!p0) continue;
      const p = { ...p0, ambient: s.ambient };
      const dark = mode === 'dark';
      const sel = `${root}[data-skin="${s.id}"][data-theme="${mode}"]`;
      const base = isPanel ? panelTokens(p, dark) : adminTokens(p, dark);
      if (isPanel && p.amb) { base['--amb-1'] = rgba(p.amb[0], dark ? .38 : .5); base['--amb-2'] = rgba(p.amb[1], dark ? .34 : .42); base['--amb-3'] = rgba(p.amb[2], dark ? .3 : .4); }
      css += `\n${sel} {\n  color-scheme: ${mode};\n${decl(base)}\n}\n`;
      css += `${root}[data-skin="${s.id}"][data-accent="skin"][data-theme="${mode}"] {\n${decl(isPanel ? accentTokens(p) : adminAccent(p))}\n}\n`;
    }
  }
  return css;
}

const PANEL_STATIC = `
/* ---------- ฟุ้งพื้นหลัง (Aurora / Sunset / Midnight) ---------- */
:root[data-ambient="1"] body::before {
  content: ""; position: fixed; inset: -25%; z-index: 0; pointer-events: none;
  background:
    radial-gradient(38% 38% at 18% 22%, var(--amb-1, transparent), transparent 72%),
    radial-gradient(34% 34% at 82% 24%, var(--amb-2, transparent), transparent 72%),
    radial-gradient(44% 44% at 52% 92%, var(--amb-3, transparent), transparent 72%);
  filter: blur(36px);
  animation: ambientDrift 30s ease-in-out infinite alternate;
}
:root[data-ambient="1"]:not(.window-active) body::before { animation-play-state: paused; }
:root[data-ambient="1"] main, :root[data-ambient="1"] .titlebar { position: relative; z-index: 1; }
:root[data-ambient="1"] .titlebar { z-index: 20; }
@keyframes ambientDrift { from { transform: translate3d(-2%, -1%, 0) rotate(0deg) scale(1); } to { transform: translate3d(3%, 2%, 0) rotate(8deg) scale(1.12); } }

/* กระจกฝ้า */
:root[data-glass="1"] .group-card, :root[data-glass="1"] .install, :root[data-glass="1"] .sheet-group {
  -webkit-backdrop-filter: blur(22px) saturate(1.5); backdrop-filter: blur(22px) saturate(1.5);
}
:root[data-glass="1"] dialog.sheet { background: color-mix(in srgb, var(--surface-2) 88%, transparent); -webkit-backdrop-filter: blur(30px) saturate(1.6); backdrop-filter: blur(30px) saturate(1.6); }

/* Terminal */
:root[data-skin="terminal"] body { font-family: ui-monospace, "JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "Noto Sans Thai", monospace; letter-spacing: -.01em; }
:root[data-skin="terminal"] h1::before { content: "> "; color: var(--accent); }
:root[data-skin="terminal"] h1::after { content: "_"; color: var(--accent); margin-left: 2px; animation: caret 1.05s steps(1) infinite; }
:root[data-skin="terminal"] .group-card, :root[data-skin="terminal"] .log-wrap, :root[data-skin="terminal"] .install { border-radius: 4px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 38%, transparent), 0 0 22px color-mix(in srgb, var(--accent) 10%, transparent); }
:root[data-skin="terminal"] .lamp.on { box-shadow: 0 0 8px var(--accent); }
:root[data-skin="terminal"] body::after { content: ""; position: fixed; inset: 0; z-index: 90; pointer-events: none; background: repeating-linear-gradient(0deg, rgba(0, 255, 170, .035) 0 1px, transparent 1px 3px); }
@keyframes caret { 50% { opacity: 0; } }

/* Paper */
:root[data-skin="paper"] .group-card, :root[data-skin="paper"] .log-wrap, :root[data-skin="paper"] .install { border-radius: 6px; }
:root[data-skin="paper"] button { border-width: 1px; }
:root[data-skin="paper"] :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }

/* สีตัวอักษรบนปุ่มหลักตามความสว่างของ accent */
:root[data-skin] button.primary:not(.stop), :root[data-skin] .sheet-head .pill-btn { color: var(--accent-ink); }

/* ตัวอย่างธีมในหน้าตั้งค่า */
.skin-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; padding: 12px 14px 14px; }
.skin-card { position: relative; display: flex; flex-direction: column; gap: 7px; padding: 8px; text-align: left; border-radius: 11px; background: var(--surface-2); border: 1px solid var(--sep); min-height: 0; box-shadow: none; }
.skin-card:hover:not(:disabled) { border-color: var(--accent); }
.skin-card.active { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-ring); }
.skin-card .pv { height: 46px; border-radius: 7px; position: relative; overflow: hidden; box-shadow: inset 0 0 0 .5px rgba(0, 0, 0, .18); }
.skin-card .pv i { position: absolute; border-radius: 4px; }
.skin-card .pv .a { left: 6px; right: 6px; top: 6px; height: 14px; }
.skin-card .pv .b { left: 6px; width: 38%; bottom: 6px; height: 10px; }
.skin-card .pv .c { right: 6px; width: 28%; bottom: 6px; height: 10px; }
.skin-card b { font-size: 12px; font-weight: 600; line-height: 1.2; }
.skin-card small { font-size: 10.5px; color: var(--muted); line-height: 1.25; }
.skin-card .tag { position: absolute; top: 12px; right: 12px; font-size: 9.5px; font-weight: 600; padding: 1px 6px; border-radius: 99px; background: rgba(0, 0, 0, .45); color: #fff; }
`;

const ADMIN_STATIC = `
/* ---------- ส่วนเสริมของธีมใน DB Studio ---------- */
html[data-skin]:not([data-skin="macos"]) body { background-image: var(--bg-grad); background-attachment: fixed; }
html[data-skin][data-theme] button.primary, html[data-skin][data-theme] a.btn.primary, html[data-skin][data-theme] button.accent,
html[data-skin][data-theme] #side a.on, html[data-skin][data-theme] #side a.on .lbl svg, html[data-skin][data-theme] #side a.on svg,
html[data-skin][data-theme] #side .side-row.on > .side-tog, html[data-skin][data-theme] #side .side-row.on > .side-tog:hover:not(:disabled),
html[data-skin][data-theme] .cmd-list li:hover, html[data-skin][data-theme] .cmd-list li.on,
html[data-skin][data-theme] ul.ac li.on, html[data-skin][data-theme] ul.ac li:hover { color: var(--accent-ink, #fff); }
html[data-skin="terminal"] body { font-family: ui-monospace, "JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "Noto Sans Thai", monospace; }
html[data-skin="terminal"] .app, html[data-skin="terminal"] table, html[data-skin="terminal"] button, html[data-skin="terminal"] input, html[data-skin="terminal"] select, html[data-skin="terminal"] textarea { border-radius: 3px; }
html[data-skin="terminal"] body::after { content: ""; position: fixed; inset: 0; z-index: 9999; pointer-events: none; background: repeating-linear-gradient(0deg, rgba(0, 255, 170, .03) 0 1px, transparent 1px 3px); }
html[data-skin="paper"] :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
`;

/* ---------- เขียนไฟล์ ---------- */
const meta = SKINS.map((s) => ({
  id: s.id, th: s.th, en: s.en, dth: s.dth, den: s.den,
  modes: ['light', 'dark'].filter((m) => s[m] || s.id === 'macos'),
  ambient: !!s.ambient, glass: !!s.glass,
  swatch: s.meta ? s.meta : Object.fromEntries(['light', 'dark'].filter((m) => s[m]).map((m) => [m, [s[m].bg, s[m].surface, s[m].accent]])),
}));
const w = (rel, txt) => fs.writeFileSync(path.join(__dirname, '..', rel), txt);
w('renderer/themes.css', build('panel') + PANEL_STATIC);
w('admin/themes.css', build('admin') + ADMIN_STATIC);
w('renderer/skins.js', `// สร้างอัตโนมัติด้วย scripts/gen-themes.js\nwindow.JS_SKINS = ${JSON.stringify(meta, null, 1)};\n`);
w('admin/core/skins.js', `// สร้างอัตโนมัติด้วย scripts/gen-themes.js\nexport const SKINS = ${JSON.stringify(meta, null, 1)};\n`);
console.log(`สร้างธีม ${SKINS.length} แบบแล้ว`);
