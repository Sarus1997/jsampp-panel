// หน้า "ส่วนประกอบและอัปเดต": ดูเวอร์ชันที่ใช้อยู่ / ตรวจเวอร์ชันใหม่ / ติดตั้งแล้วสลับใช้งาน / ลบเวอร์ชันเก่า
(() => {
  const $ = (id) => document.getElementById(id);
  const T = (k, v) => window.t(k, v);
  const dlg = $('comp-dialog');
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const seriesOf = (v) => v.split('.').slice(0, 2).join('.');
  const cmp = (a, b) => {
    const x = a.split('.').map(Number),
      y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  };

  const nodeManager = window.createRuntimeManager($('node-manager'), window.api.node);
  window.api.node.progress(nodeManager.progress);
  function tab(node) {
    $('node-manager').hidden = !node;
    $('maria-manager').hidden = node;
    $('tab-node').setAttribute('aria-pressed', String(node));
    $('tab-maria').setAttribute('aria-pressed', String(!node));
    if (node) nodeManager.refresh();
  }
  $('tab-node').onclick = () => tab(true);
  $('tab-maria').onclick = () => tab(false);
  let info = null; // ผลจาก comp:list / comp:check
  let remote = null; // รายการซีรีส์บนเซิร์ฟเวอร์ (หลังตรวจ)
  let working = false; // กำลังติดตั้ง/ตรวจ
  let confirming = null; // เวอร์ชันที่รอกดยืนยัน
  let showOther = false;
  let backup = true;
  let status = null; // สถานะจาก main (installing ฯลฯ)
  let checkError = '';

  const msg = (text, kind) => {
    const m = $('comp-msg');
    m.hidden = !text;
    m.textContent = text || '';
    m.className = `comp-msg ${kind || ''}`;
  };
  const setSwitch = (b, on) => b.setAttribute('aria-checked', String(!!on));

  async function refresh() {
    info = await window.api.comp.list();
    draw();
  }

  function chip(text, cls) {
    return el('span', `vchip ${cls || ''}`, text);
  }

  function actionButton(version, label, primary) {
    const b = el('button', primary ? 'primary' : '', label);
    b.type = 'button';
    b.disabled = working || !!status?.installing;
    b.addEventListener('click', () => {
      confirming = version;
      draw();
    });
    return b;
  }

  function row(version, { tags = [], sub = '', actions = [] }) {
    const r = el('div', 'setting-row comp-row');
    const left = el('div', 'grow');
    const head = el('strong', 'ver', version);
    const tagBox = el('span', 'tags');
    tags.forEach((t) => tagBox.append(t));
    const line = el('div', 'ver-line');
    line.append(head, tagBox);
    left.append(line);
    if (sub) left.append(el('p', 'hint', sub));
    const act = el('div', 'acts');
    actions.forEach((a) => act.append(a));
    r.append(left, act);
    if (confirming === version) {
      const cur = info.active,
        cross =
          cur &&
          seriesOf(cur) !== seriesOf(version) &&
          info.dataVersion &&
          seriesOf(info.dataVersion) !== seriesOf(version);
      const box = el('div', 'confirm');
      box.append(
        el(
          'p',
          '',
          cross
            ? T('compConfirmCross', { from: seriesOf(info.dataVersion), to: seriesOf(version) })
            : T('compConfirmSame', { v: version }),
        ),
      );
      const ok = el('button', 'primary', T('compConfirm'));
      ok.type = 'button';
      const no = el('button', '', T('cancel'));
      no.type = 'button';
      no.addEventListener('click', () => {
        confirming = null;
        draw();
      });
      ok.addEventListener('click', () => doInstall(version));
      const bx = el('div', 'acts');
      bx.append(no, ok);
      box.append(bx);
      r.classList.add('has-confirm');
      r.append(box);
    }
    return r;
  }

  function draw() {
    if (!info) return;
    const cur = $('comp-current');
    if (!info.supported && !info.active) cur.textContent = T('compNone');
    else if (info.custom) cur.textContent = T('compCustom');
    else {
      const bits = [info.active ? `MariaDB ${info.active}` : T('compNone')];
      if (info.update) bits.push(T('compNewer', { v: info.update.version }));
      else if (!checkError && info.active && remote?.some((s) => s.series === seriesOf(info.active)))
        bits.push(T('compUpToDate'));
      else bits.push(T('compNeverChecked'));
      if (info.dataVersion && info.dataVersion !== info.active)
        bits.push(T('compDataVer', { v: info.dataVersion }));
      cur.textContent = bits.join(' · ');
    }
    $('comp-check').disabled = working || !info.supported || info.custom;
    $('comp-check').textContent = working && !status?.installing ? T('compChecking') : T('compCheck');
    setSwitch($('comp-backup-switch'), backup);
    setSwitch($('comp-auto-switch'), info.autoCheck);

    const box = $('comp-lists');
    box.replaceChildren();
    if (info.custom) return;
    const lockInstall = !info.supported;

    // ติดตั้งในเครื่อง
    if (info.installed.length) {
      const g = el('div', 'sheet-group');
      g.append(el('div', 'group-title', T('compInstalledHdr')));
      for (const e of info.installed) {
        const tags = [];
        if (e.active) tags.push(chip(T('compActive'), 'on'));
        if (e.external) tags.push(chip(T('compBundled')));
        if (info.dataVersion === e.version) tags.push(chip(T('compDataTag')));
        const blocked = info.dataVersion && cmp(seriesOf(info.dataVersion), seriesOf(e.version)) > 0;
        const acts = [];
        if (!e.active) {
          if (blocked) acts.push(el('span', 'hint', T('compBlocked')));
          else acts.push(actionButton(e.version, T('compUse')));
          if (e.removable) {
            const del = el('button', 'danger', T('compRemove'));
            del.type = 'button';
            del.disabled = working || !!status?.installing;
            del.addEventListener('click', async () => {
              if (!confirm(T('compRemoveAsk', { v: e.version }))) return;
              const r = await window.api.comp.remove(e.version);
              if (r.ok === false) msg(r.error, 'err');
              else {
                info = r;
                toast(T('compRemoved'));
              }
              draw();
            });
            acts.push(del);
          }
        }
        if (info.supported) {
          const repair = el('button', '', T('compRepair'));
          repair.type = 'button';
          repair.disabled = working || !!status?.installing || (e.active && !!status?.mariadb?.running);
          repair.onclick = () => {
            if (confirm(T('compRepairAsk', { v: e.version }))) doInstall(e.version, true);
          };
          acts.push(repair);
        }
        g.append(row(e.version, { tags, actions: acts }));
      }
      box.append(g);
    }

    // ติดตั้งเพิ่มได้ (จากเซิร์ฟเวอร์ — ต้องกดตรวจก่อน)
    if (remote) {
      const have = new Set(info.installed.map((x) => x.version));
      const rows = remote
        .filter(
          (s) =>
            !have.has(s.latest) &&
            (s.lts || showOther || (info.active && s.series === seriesOf(info.active))),
        )
        .filter((s) => !info.dataVersion || cmp(seriesOf(info.dataVersion), s.series) <= 0);
      const hiddenCount = remote.filter(
        (s) => !s.lts && !(info.active && s.series === seriesOf(info.active)),
      ).length;
      const options = remote
        .filter(
          (s) =>
            (showOther || s.lts || s.series === seriesOf(info.active || '')) &&
            (!info.dataVersion || cmp(seriesOf(info.dataVersion), s.series) <= 0),
        )
        .flatMap((s) => s.versions)
        .filter((v) => !have.has(v) && !rows.some((s) => s.latest === v));
      if (rows.length || hiddenCount || options.length) {
        const g = el('div', 'sheet-group');
        g.append(el('div', 'group-title', T('compAvailHdr')));
        for (const s of rows) {
          const isUpdate =
            info.active && s.series === seriesOf(info.active) && cmp(s.latest, info.active) > 0;
          const tags = [
            chip(`${s.series}`, ''),
            chip(s.lts ? T('compLts') : T('compRolling'), s.lts ? 'lts' : 'warn'),
          ];
          g.append(
            row(s.latest, {
              tags,
              actions: [
                actionButton(
                  s.latest,
                  isUpdate ? T('compUpdateNow') : T('compInstallUse'),
                  isUpdate || !info.active,
                ),
              ],
            }),
          );
        }
        if (options.length) {
          const line = el('div', 'setting-row comp-picker');
          const select = el('select', 'select-input');
          select.setAttribute('aria-label', T('compChoose'));
          select.add(new Option(T('compChoose'), ''));
          for (const v of options) select.add(new Option(v, v));
          if (options.includes(confirming)) select.value = confirming;
          select.onchange = () => {
            confirming = select.value || null;
            draw();
          };
          select.disabled = working || !!status?.installing;
          line.append(select);
          g.append(line);
          if (select.value) g.append(row(select.value, {}));
        }
        if (hiddenCount) {
          const more = el('button', 'link-btn', showOther ? T('compHideOther') : T('compShowOther'));
          more.type = 'button';
          more.addEventListener('click', () => {
            showOther = !showOther;
            draw();
          });
          const w = el('div', 'setting-row more');
          w.append(more);
          g.append(w);
        }
        box.append(g);
      }
    }
    if (lockInstall && !info.installed.length) msg(T('stNoAuto'), 'warn');
  }

  async function check(force = true) {
    if (working || !info?.supported || info.custom) return;
    working = true;
    checkError = '';
    msg('');
    draw();
    const r = await window.api.comp.check(force).catch((e) => ({ ok: false, error: e.message }));
    working = false;
    if (r.ok === false) {
      checkError = r.error || T('compOffline');
      msg(`${T('compOffline')}: ${checkError}`, 'err');
    } else {
      info = r;
      remote = r.remote;
    }
    draw();
  }

  async function doInstall(version, repair = false) {
    if (working || status?.installing) return;
    confirming = null;
    working = true;
    msg('');
    draw();
    $('comp-progress').hidden = false;
    $('comp-bar').value = 0;
    $('comp-progress-text').textContent = T('compBusy');
    const r = await window.api.comp
      .install({ version, backup, repair })
      .catch((e) => ({ ok: false, error: e.message }));
    working = false;
    $('comp-progress').hidden = true;
    if (r.ok === false) msg(r.error, 'err');
    else if (repair) msg('MariaDB ' + version + ' · ' + T('compDone'), 'ok');
    else {
      msg(T('compOk', { v: version }), 'ok');
      toast(T('compOk', { v: version }));
    }
    await refresh();
    if (remote) {
      try {
        const c = await window.api.comp.check(false);
        if (c.ok !== false) {
          info = c;
          remote = c.remote;
          draw();
        }
      } catch {}
    }
  }

  window.addEventListener('install:progress', (e) => {
    if (!dlg.open) return;
    $('comp-progress').hidden = false;
    $('comp-bar').value = e.detail.pct;
    $('comp-progress-text').textContent = `${e.detail.pct}% — ${e.detail.text}`;
  });

  $('comp-check').addEventListener('click', () => check(true));
  $('comp-backup-switch').addEventListener('click', () => {
    backup = !backup;
    draw();
  });
  $('comp-auto-switch').addEventListener('click', async () => {
    info.autoCheck = !info.autoCheck;
    await window.api.comp.setAuto(info.autoCheck);
    draw();
  });
  $('comp-backups').addEventListener('click', () => window.api.comp.openBackups());
  window.addEventListener('prefs:change', () => {
    if (dlg.open) {
      draw();
      nodeManager.draw();
    }
  });

  window.Updates = {
    async open({ focus, node } = {}) {
      msg('');
      confirming = null;
      window.openSheet(dlg);
      tab(node || (!focus && !!status?.nodeUpdate && !status?.update));
      if ($('node-manager').hidden) nodeManager.refresh();
      nodeManager.check(false);
      await refresh();
      await check(false); // เปิดครั้งแรกให้ตรวจให้เลย (ใช้ผลที่แคชไว้ 10 นาที)
      if (focus && remote && info.installed.every((x) => x.version !== focus)) {
        confirming = focus;
        draw();
      }
    },
    onState(s) {
      status = s;
      $('tab-node').textContent = s.nodeUpdate ? 'Node.js · ↑ ' + s.nodeUpdate : 'Node.js';
      if (dlg.open) {
        draw();
        if (!$('node-manager').hidden) nodeManager.refresh();
      }
    },
  };
})();
