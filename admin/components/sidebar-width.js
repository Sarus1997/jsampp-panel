import { store } from '../core/state.js';

export function initSidebarWidth() {
  const app = document.querySelector('.app');
  const handle = document.createElement('div');
  handle.className = 'side-divider';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-controls', 'side');
  handle.setAttribute('aria-valuemin', '210');
  const label = () => {
    handle.title = document.documentElement.lang === 'th'
      ? 'ลากหรือใช้ลูกศรซ้ายขวาเพื่อปรับแถบข้าง ดับเบิลคลิกเพื่อคืนค่า'
      : 'Drag or use arrow keys to resize sidebar. Double-click to reset.';
    handle.setAttribute('aria-label', handle.title);
  };
  label();
  new MutationObserver(label).observe(document.documentElement, { attributeFilter: ['lang'] });
  app.append(handle);

  const saved = store.get('side_width', 268);
  let preferred = Number.isFinite(saved) ? saved : 268;
  let width, max, drag;
  function render(value) {
    width = Math.round(Math.max(210, Math.min(max, value)));
    app.style.setProperty('--side-width', width + 'px');
    handle.setAttribute('aria-valuenow', width);
  }
  function fit() {
    max = Math.max(268, Math.min(520, Math.floor(app.clientWidth * 0.42)));
    handle.setAttribute('aria-valuemax', max);
    render(preferred);
  }
  fit();
  new ResizeObserver(fit).observe(app);

  function commit(value) {
    render(value);
    preferred = width;
    store.set('side_width', width);
  }
  handle.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    handle.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, width };
    handle.classList.add('dragging');
  };
  handle.onpointermove = e => {
    if (drag?.id === e.pointerId) render(drag.width + e.clientX - drag.x);
  };
  handle.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    if (drag.width !== width) commit(width);
    drag = null;
    handle.classList.remove('dragging');
  };
  handle.onpointercancel = () => render(preferred);
  handle.ondblclick = () => commit(268);
  handle.onkeydown = e => {
    const sizes = { ArrowLeft: width - 10, ArrowRight: width + 10, Home: 210, End: max, Enter: 268 };
    if (!Object.hasOwn(sizes, e.key)) return;
    e.preventDefault();
    commit(sizes[e.key]);
  };
}
