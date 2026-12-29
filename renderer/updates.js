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
  const names = {php:'PHP', python:'Python'};
  const messages = {};
  let selected = 'maria';
  function drawLanguage() {
    const key = selected;
    if (!names[key] || !status?.languages) return;
    const pkg = status.languages[key], service = status[key];
    const progress = status.languages.progress;
    const active = progress?.key === key;
    const busy = pkg.checking || !!progress || status.installing || !!service.transition;
    $('runtime-name').textContent = names[key] + (pkg.current ? ' · ' + pkg.current : '');
    $('runtime-source').textContent = T(pkg.override ? 'langOverride' : pkg.managed ? 'langManaged'
      : service.installed ? 'langReady' : 'langMissing');
    $('runtime-check').textContent = T(pkg.checking ? 'compChecking' : 'compCheck');
    $('runtime-check').disabled = busy || !pkg.supported;
    $('runtime-version').textContent = !pkg.supported ? T('runtimeWindows')
      : !pkg.checked ? T(pkg.checking ? 'compChecking' : 'compCheck')
      : pkg.update ? T('compNewer',{v:pkg.version}) : names[key]+' '+pkg.version;
    const latest = pkg.current && cmp(pkg.current,pkg.version)>=0;
    $('runtime-detail').textContent = T(pkg.override ? 'langOverride' : latest && pkg.checked
      ? 'compUpToDate' : 'runtimeHint');
    $('runtime-install').hidden = !pkg.supported || pkg.override || !pkg.checked || !!latest;
    $('runtime-install').disabled = busy;
    $('runtime-install').textContent = T(service.running ? 'runtimeRestart' : pkg.current ? 'runtimeApply' : 'compInstallUse');
    $('runtime-progress').hidden = !active;
    if (active) {
      $('runtime-percent').textContent = T('langInstalling')+' '+progress.pct+'%';
      $('runtime-bar').value = progress.pct;
    }
    $('runtime-message').hidden = !messages[key];
    $('runtime-message').textContent = messages[key] || '';
  }
  async function languageAction(install,force=false) {
    const key = selected;
    const pkg = status?.languages?.[key];
    if (!pkg?.supported || pkg.checking || status.languages.progress) return;
    messages[key] = '';
    $('runtime-install').disabled = $('runtime-check').disabled = true;
    try {
      const result = await (install ? window.api.installLanguage(key,pkg.version) : window.api.checkLanguage(key,force));
      if (!result.ok) messages[key] = result.error;
      else if (install) messages[key] = T('langManaged')+' · '+pkg.version;
    } catch (e) { messages[key] = e.message; }
    drawLanguage();
  }
  $('runtime-check').onclick = () => languageAction(false,true);
  $('runtime-install').onclick = () => languageAction(true);
  const tabs = ['maria','node','php','python'];
  function tab(key) {
    selected = key;
    $('node-manager').hidden = key !== 'node';
    $('maria-manager').hidden = key !== 'maria';
    $('language-manager').hidden = !names[key];
    for (const id of tabs) $('tab-'+id).setAttribute('aria-pressed', String(id===key));
    if (key==='node') nodeManager.refresh();
    if (names[key]) {
      drawLanguage();
      languageAction(false);
    }
  }
  for (const key of tabs) $('tab-'+key).onclick = () => tab(key);
  let info = null; // ผลจาก comp:list / comp:check
  let remote = null; // รายการซีรีส์บนเซิร์ฟเวอร์ (หลังตรวจ)
  let working = false; // กำลังติดตั้ง/ตรวจ
  let confirming = null; // เวอร์ชันที่รอกดยืนยัน
  let showOther = false;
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
      box.append(el('p', 'hint', T('pauseSharing')));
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

  function restorePicker() {
    const host = $('comp-recovery');
    const selected = $('snapshot-select')?.value;
    host.replaceChildren();
    if (info.custom || !info.snapshots?.length) {
      host.append(el('p', 'hint', T('noSnapshots')));
      return;
    }
    const select = el('select');
    select.id = 'snapshot-select';
    select.setAttribute('aria-label', T('snapshotTitle'));
    for (const snapshot of info.snapshots) {
      const stamp = new Date(snapshot.created).toLocaleString(window.__lang === 'th' ? 'th-TH' : 'en-US');
      select.add(new Option(stamp + ' · MariaDB ' + snapshot.version, snapshot.id));
    }
    if (info.snapshots.some(s => s.id === selected)) select.value = selected;
    const restore = el('button', 'danger', T('restoreDb'));
    restore.type = 'button';
    const hint = el('p', 'hint');
    const current = () => info.snapshots.find(s => s.id === select.value);
    select.onchange = () => {
      const s = current();
      const installed = info.installed.some(i => i.version === s.version);
      hint.textContent = installed ? T('restoreHint') : T('restoreNeeds', { v: s.version });
      restore.textContent = installed ? T('restoreDb') : T('restoreDownload');
      restore.disabled = working || !!status?.installing;
    };
    select.onchange();
    restore.onclick = async () => {
      if (working || status?.installing) return;
      const s = current();
      if (!info.installed.some(i => i.version === s.version)) {
        if (confirm(T('restoreNeeds', { v: s.version }) + '\n' + T('pauseSharing'))) await doInstall(s.version, true);
        return;
      }
      if (!confirm(T('restoreAsk', { v: select.selectedOptions[0].text }))) return;
      working = true;
      msg(T('compBusy'));
      draw();
      try {
        const result = await window.api.comp.restore(s.id);
        if (!result.ok) throw Error(result.error);
        msg(T('restoreOk'), 'ok');
      } catch (e) { msg(e.message, 'err'); }
      finally { working = false; await refresh(); }
    };
    const line = el('div', 'setting-row');
    line.append(select, restore);
    host.append(line, hint);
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
    restorePicker();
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
        const blocked = info.dataVersion && cmp(info.dataVersion, e.version) > 0;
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
            if (confirm(T('compRepairAsk', { v: e.version }) + '\n' + T('pauseSharing'))) doInstall(e.version, true);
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
        .filter((s) => !info.dataVersion || cmp(info.dataVersion, s.latest) <= 0);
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
        .filter((v) => (!info.dataVersion || cmp(v, info.dataVersion) >= 0) && !have.has(v) && !rows.some((s) => s.latest === v));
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
      .install({ version, repair })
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
      drawLanguage();
    }
  });

  window.Updates = {
    async open({ focus, node } = {}) {
      msg('');
      confirming = null;
      window.openSheet(dlg);
      const language = Object.keys(names).find(k=>status?.languages?.[k]?.update);
      tab(node ? 'node' : focus || status?.update ? 'maria' : status?.nodeUpdate ? 'node' : language || 'maria');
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
      for (const [key,name] of Object.entries(names)) {
        const pkg = s.languages?.[key];
        $('tab-'+key).textContent = name+(pkg?.update ? ' ↑' : '');
      }
      if (dlg.open) drawLanguage();
      $('tab-node').textContent = s.nodeUpdate ? 'Node.js · ↑ ' + s.nodeUpdate : 'Node.js';
      if (dlg.open) {
        draw();
        if (!$('node-manager').hidden) nodeManager.refresh();
      }
    },
  };
})();
