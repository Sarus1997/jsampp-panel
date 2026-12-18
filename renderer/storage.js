(() => {
  const get = id => document.getElementById('storage-' + id);
  const dialog = get('dialog');
  const list = get('list');
  const message = get('status');
  const refresh = get('refresh');
  const clean = get('clean');
  const selected = new Map();
  let busy = false;

  function format(bytes) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      unit++;
    }
    return bytes.toLocaleString(window.__lang, { maximumFractionDigits: 1 }) + ' ' + units[unit];
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function updateSelection() {
    const total = [...selected.values()].reduce((sum, item) => sum + item.bytes, 0);
    get('selected').textContent = t('diskSelected', { count: selected.size, size: format(total) });
    clean.disabled = busy || !selected.size;
    refresh.disabled = busy;
  }

  function render({ root, rows }) {
    get('root').textContent = root;
    const total = rows.reduce((sum, row) => sum + row.bytes, 0);
    let available = 0;
    for (const row of rows) {
      const group = element('section', undefined, 'sheet-group');
      const header = element('div', undefined, 'setting-row');
      header.append(element('strong', row.name), element('strong', format(row.bytes)));
      const usage = element('progress');
      usage.max = total || 1;
      usage.value = row.bytes;
      usage.setAttribute('aria-label', row.name);
      group.append(header, usage);
      const locked = row.running || row.incomplete;
      if (locked || !row.items.length) {
        const key = row.running ? 'diskRunning' : row.incomplete ? 'diskIncomplete' : 'diskNone';
        group.append(element('p', t(key), 'storage-note muted'));
      }
      for (const item of row.items) {
        const label = element('label', undefined, 'setting-row');
        const check = element('input');
        check.type = 'checkbox';
        check.disabled = locked;
        if (!locked) available += item.bytes;
        check.onchange = () => {
          if (check.checked) selected.set(item.key, { ...item, name: row.name + '/' + item.relative });
          else selected.delete(item.key);
          updateSelection();
        };
        label.append(check, element('span', item.relative), element('span', format(item.bytes)));
        group.append(label);
      }
      list.append(group);
    }
    if (!rows.length) list.append(element('p', t('diskEmpty'), 'muted'));
    get('total').textContent = format(total);
    get('available').textContent = format(available);
  }

  async function scan(keys) {
    if (busy) return;
    busy = true;
    selected.clear();
    updateSelection();
    list.replaceChildren();
    get('total').textContent = get('available').textContent = '—';
    get('root').textContent = '';
    message.textContent = t(keys ? 'diskDeleting' : 'diskScanning');
    let result = '';
    try {
      if (keys) {
        const { removed, failed } = await window.api.storage.clean(keys);
        result = t('diskRemoved', { size: format(removed) });
        if (failed.length) result += '\n' + t('diskFailed') + ' ' + failed.join(', ');
      }
      render(await window.api.storage.scan());
      message.textContent = result;
    } catch (error) {
      message.textContent = result + ' ' + t('diskRetry') + ' ' + error.message;
    } finally {
      busy = false;
      updateSelection();
    }
  }

  get('open').onclick = () => {
    window.openSheet(dialog);
    scan();
  };
  refresh.onclick = () => scan();
  clean.onclick = () => {
    const paths = [...selected.values()].map(item => item.name).join('\n');
    const prompt = [t('diskConfirm'), get('selected').textContent, get('root').textContent, paths];
    if (selected.size && window.confirm(prompt.join('\n\n'))) scan([...selected.keys()]);
  };
})();
