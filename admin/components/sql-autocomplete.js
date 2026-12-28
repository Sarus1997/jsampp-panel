import { el } from '../core/dom.js';

export function attachAutocomplete(ta, getWords) {
  const list = el('ul', { class: 'ac', role: 'listbox', hidden: true });
  let items = [], active = -1;

  const close = () => {
    list.hidden = true;
    items = [];
    active = -1;
  };

  const wordAt = () => {
    const pos = ta.selectionStart;
    const m = /[\w$]*$/.exec(ta.value.slice(0, pos));
    return { start: pos - m[0].length, text: m[0], pos };
  };

  const draw = () => {
    list.replaceChildren(...items.map((w, i) => el('li', {
      role: 'option',
      class: i === active ? 'on' : '',
      onmousedown: (e) => { e.preventDefault(); accept(i); },
    }, w.text, el('small', {}, w.kind))));
    list.hidden = !items.length;
  };

  const accept = (i) => {
    const w = wordAt();
    ta.setRangeText(items[i].text, w.start, w.pos, 'end');
    ta.dispatchEvent(new Event('input'));
    close();
    ta.focus();
  };

  ta.addEventListener('input', () => {
    const w = wordAt();
    if (w.text.length < 2) return close();
    const lc = w.text.toLowerCase();
    items = getWords()
      .filter((x) => x.text.toLowerCase().startsWith(lc) && x.text.toLowerCase() !== lc)
      .slice(0, 10);
    active = items.length ? 0 : -1;
    draw();
  });

  ta.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Tab' && active >= 0) { e.preventDefault(); accept(active); }
    else if (e.key === 'Escape') close();
  });

  ta.addEventListener('blur', () => setTimeout(close, 150));
  return list;
}