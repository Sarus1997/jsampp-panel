import { lang, t } from './i18n.js';

export const $ = (s) => document.querySelector(s);

export function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') value = typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint'
      ? String(v)
      : '';
    else if (['checked', 'disabled', 'multiple', 'selected', 'hidden', 'readOnly', 'required'].includes(k)) e[k] = true;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid != null && kid !== false) e.append(kid.nodeType ? kid : String(kid));
  }
  if (value !== undefined) e.value = value;
  return e;
}

export function put(parent, ...kids) {
  parent.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
}

export const SVG = 'http://www.w3.org/2000/svg';

export function svg(tag, props, ...kids) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v != null && v !== false) e.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid != null && kid !== false) e.append(kid.nodeType ? kid : String(kid));
  }
  return e;
}

export function icon(name, size = 14) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    up: 'M12 16V4m-5 5l5-5 5 5M4 20h16',
    down: 'M12 4v12m-5-5l5 5 5-5M4 20h16',
    gear: 'M4 7h10m4 0h2M4 17h2m4 0h10M16 5v4M8 15v4',
    bolt: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
    chart: 'M5 20V10m7 10V4m7 16v-7',
    db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3v12c0 1.7-3.6 3-8 3s-8-1.3-8-3V6zm0 6c0 1.7 3.6 3 8 3s8-1.3 8-3M4 6c0 1.7 3.6 3 8 3s8-1.3 8-3',
    table: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5zm0 4h18M9 9v12',
    view: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zm10 3a3 3 0 100-6 3 3 0 000 6z',
    col: 'M4 6h16M4 12h16M4 18h10',
    server: 'M4 5a2 2 0 012-2h12a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm0 10a2 2 0 012-2h12a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4zM8 7h.01M8 17h.01',
    sql: 'M8 9l3 3-3 3m5 0h3M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2z',
    search: 'M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z',
    moon: 'M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z',
    sun: 'M12 3v2m0 14v2m9-9h-2M5 12H3m15.36-6.36l-1.41 1.41M7.05 16.95l-1.41 1.41m12.72 0l-1.41-1.41M7.05 7.05L5.64 5.64M12 8a4 4 0 100 8 4 4 0 000-8z',
    globe: 'M12 2a10 10 0 100 20 10 10 0 000-20zm0 0c2.7 2.7 4 6.1 4 10s-1.3 7.3-4 10m0-20c-2.7 2.7-4 6.1-4 10s1.3 7.3 4 10M2.5 9h19M2.5 15h19',
    refresh: 'M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15',
    lock: 'M7 11V7a5 5 0 0110 0v4M5 11h14a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2v-7a2 2 0 012-2z',
    key: 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 11-7.778 7.778 5.5 5.5 0 017.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
    logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9',
  };
  return svg(
    'svg',
    {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    },
    svg('path', { d: paths[name] || paths.table })
  );
}

export function toast(msg, isErr = false) {
  const node = el('div', { class: 'toast' + (isErr ? ' err' : ''), role: isErr ? 'alert' : 'status' }, msg);
  let stack = document.querySelector('.toast-stack');
  if (!stack) { stack = el('div',{class:'toast-stack'}); document.body.append(stack); }
  stack.append(node);
  while(stack.children.length>4) stack.firstElementChild.remove();
  setTimeout(() => node.remove(), isErr ? 7000 : 2600);
}

export async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(e.message, true);
  }
}

export const fmtBytes = (n) => {
  n = Number(n) || 0;
  return n < 1024 ? `${n} B`
    : n < 1048576 ? `${(n / 1024).toFixed(1)} KB`
      : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB`
        : `${(n / 1073741824).toFixed(2)} GB`;
};

export const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');

export const fmtUptime = (s) => {
  s = Number(s) || 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return lang() === 'en'
    ? `${d ? d + 'd ' : ''}${h ? h + 'h ' : ''}${m}m`
    : `${d ? d + ' วัน ' : ''}${h ? h + ' ชม. ' : ''}${m} นาที`;
};

export function downloadText(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function dialog(title, content, buttons = [], wide = false) {
  const dlg = el(
    'dialog',
    { class: 'dlg' + (wide ? ' wide' : '') },
    el('h2', {}, title),
    content,
    el('div', { class: 'bar' }, buttons, el('button', { onclick: () => dlg.close() }, t('close')))
  );
  dlg.addEventListener('close', () => dlg.remove());
  // ปิดแบบมีอนิเมชัน (macOS sheet): ใช้ dlg.close() ได้ตามเดิม
  const nativeClose = dlg.close.bind(dlg);
  dlg.close = (v) => {
    if (!dlg.open || dlg.classList.contains('closing')) return;
    if (document.documentElement.dataset.motion !== 'full' || matchMedia('(prefers-reduced-motion: reduce)').matches) { nativeClose(v); return; }
    dlg.classList.add('closing');
    let done = false;
    const finish = () => { if (done) return; done = true; dlg.classList.remove('closing'); nativeClose(v); };
    dlg.addEventListener('animationend', (e) => { if (e.target === dlg) finish(); });
    setTimeout(finish, 220);
  };
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}