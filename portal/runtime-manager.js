// Shared by the isolated Electron renderer and the project portal.
(() => {
  'use strict';
  const el = (tag, text = '', cls = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const t = (th, en) => (window.__lang === 'en' ? en : th);
  const option = (select, value, text) => select.add(new Option(text, value));
  window.createRuntimeManager = (host, api) => {
    host.classList.add('runtime-manager');
    let busy = false,
      checking = false,
      status,
      releases = [],
      checkError = '';
    let major = '',
      version = '',
      notice = '',
      failed = false;
    const message = el('div', '', 'rt-notice');
    message.setAttribute('role', 'status');
    const button = (label, click, cls = '') => {
      const b = el('button', label, 'button ' + cls);
      b.type = 'button';
      b.disabled = busy;
      b.addEventListener('click', click);
      return b;
    };
    function notify(text, error = false) {
      notice = text;
      failed = error;
      message.textContent = text;
      message.classList.toggle('rt-error', error);
    }
    async function change(action, v) {
      if (busy) return;
      if (action !== 'remove' && action !== 'reinstall' && !confirm(t(
        'ตรวจสอบความเข้ากันได้และพักการแชร์เว็บชั่วคราวระหว่างดำเนินการ Node.js ' + v + ' หรือไม่?',
        'Check compatibility and temporarily pause website sharing for Node.js ' + v + '?'
      ))) { draw(); return; }
      if (
        action === 'remove' &&
        !confirm(
          t(
            `ลบสำเนา Node.js ${v} ที่ดาวน์โหลดไว้หรือไม่? การแชร์เว็บจะพักชั่วคราว โปรเจกต์ที่ระบุรุ่นนี้อาจต้องติดตั้งใหม่ก่อนเปิดใช้งาน`,
            `Remove the downloaded copy of Node.js ${v}? Sharing will pause. Pinned services may need it reinstalled.`,
          ),
        )
      )
        return;
      if (
        action === 'reinstall' &&
        !confirm(
          t(
            `ดาวน์โหลด Node.js ${v} ใหม่และตรวจ SHA-256 ก่อนแทนที่สำเนาของผู้ใช้? การแชร์เว็บจะพักชั่วคราว`,
            `Download Node.js ${v} again and verify SHA-256 before replacing the user copy? Sharing will pause.`,
          ),
        )
      )
        return;
      busy = true;
      notify(t('กำลังดำเนินการ…', 'Working…'));
      draw();
      try {
        status = await api.manage(action, v);
        notify(t('เสร็จแล้ว', 'Done') + ' · ' + v);
      } catch (e) {
        notify(e.message, true);
      } finally {
        busy = false;
        draw();
      }
    }

    function draw() {
      if (!status) return;
      const r = status;
      const header = el('div', '', 'rt-line');
      const summary = el('div', '', 'rt-grow');
      summary.append(
        el('strong', 'Node.js · ' + (r.effective === 'system' ? r.system : r.effective)),
        el(
          'p',
          t('Node.js ของระบบ', 'System') + ' ' + r.system + (r.latestLts ? '  ·  LTS ' + r.latestLts : ''),
        ),
      );
      const checkBtn = button(
        checking ? t('กำลังตรวจ…', 'Checking…') : t('ตรวจหาเวอร์ชันใหม่', 'Check for updates'),
        () => check(true),
      );
      checkBtn.disabled ||= checking;
      header.append(summary, checkBtn);
      host.replaceChildren(header, message);
      notify(notice, failed);
      if (checkError) host.append(el('p', checkError, 'rt-error'));
      if (r.update && !checkError) {
        const line = el('div', '', 'rt-line rt-update');
        line.append(
          el('strong', t('มีรุ่นใหม่ในซีรีส์เดิม', 'Same-major update') + ' · ' + r.update),
          button(t('เลือกรุ่นนี้', 'Choose version'), () => {
            major = r.update.split('.')[0];
            version = r.update;
            draw();
            host.querySelector('.rt-download input')?.focus();
          }),
        );
        host.append(line);
      }
      const controls = el('div', '', 'rt-line');
      const select = el('select');
      select.setAttribute('aria-label', t('ค่าเริ่มต้น Node.js', 'Node.js default'));
      option(select, 'auto', t('อัตโนมัติ · รุ่นสูงสุดที่ติดตั้ง', 'Auto · highest installed'));
      option(select, 'system', 'System · ' + r.system);
      for (const v of r.installed) option(select, v, 'Node.js ' + v);
      if (![...select.options].some((o) => o.value === r.selected))
        option(select, r.selected, r.selected + ' · ' + t('ไม่พบ', 'missing'));
      select.value = r.selected;
      select.disabled = busy;
      select.onchange = () => change('select', select.value);
      controls.append(el('strong', t('ค่าเริ่มต้น', 'Default')), select);
      if (r.previous && r.previous !== r.effective) {
        const back = button(t('ย้อนกลับไป ', 'Roll back to ') + r.previous,
          () => change('rollback', r.previous));
        back.disabled = busy || !r.canRollback;
        if (!r.canRollback) back.title = t('ต้องติดตั้งรุ่นก่อนหน้าอีกครั้ง', 'Reinstall the previous version first');
        controls.append(back);
      }
      host.append(
        controls,
        el(
          'p',
          t(
            'ใช้กับบริการที่ตั้งเป็น auto เมื่อเริ่มครั้งถัดไป รุ่นที่ระบุไว้ในโปรเจกต์จะคงเดิม',
            'Applies to auto services on next start. Per-service pins stay unchanged.',
          ),
        ),
      );

      const download = el('div', '', 'rt-download');
      const series = el('select'),
        build = el('select'),
        exact = el('input');
      series.setAttribute('aria-label', t('ซีรีส์ Node.js', 'Node.js series'));
      build.setAttribute('aria-label', t('รุ่นที่ดาวน์โหลดได้', 'Available builds'));
      exact.setAttribute('aria-label', t('ระบุเวอร์ชัน', 'Exact version'));
      exact.placeholder = '22.24.0';
      const groups = new Map();
      for (const item of releases) {
        const key = item.version.split('.')[0];
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      for (const [key, items] of groups) option(series, key, key + '.x' + (items[0].lts ? ' LTS' : ''));
      if (!groups.has(major)) major = (r.update || r.latestLts || releases[0]?.version || '').split('.')[0];
      series.value = major;
      const install = button(
        t('ติดตั้ง', 'Install'),
        () => change(r.installed.includes(version) ? 'select' : 'install', version),
        'primary',
      );
      function sync() {
        version = exact.value.trim().replace(/^v/, '');
        build.value = version;
        const installed = r.installed.includes(version);
        install.textContent = installed ? t('ใช้เป็นค่าเริ่มต้น', 'Set default') : t('ติดตั้ง', 'Install');
        install.disabled = busy || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version);
      }
      function fill() {
        build.replaceChildren();
        for (const x of groups.get(major) || [])
          option(build, x.version, x.version + (x.lts ? ' LTS' : '') + ' · npm ' + x.npm);
        exact.value = version || build.value;
        sync();
      }
      series.onchange = () => {
        major = series.value;
        version = '';
        fill();
      };
      build.onchange = () => {
        exact.value = build.value;
        sync();
      };
      exact.oninput = sync;
      series.disabled = build.disabled = exact.disabled = busy;
      fill();
      if (groups.size) download.append(series, build);
      download.append(exact, install);
      host.append(
        el('h4', t('เลือกหรือพิมพ์เวอร์ชัน', 'Select or enter a version')),
        download,
        el(
          'p',
          t(
            'ดาวน์โหลดจาก nodejs.org และตรวจ SHA-256 ก่อนติดตั้ง',
            'Downloads from nodejs.org with SHA-256 verification.',
          ),
        ),
      );
      host.append(el('h4', t('ติดตั้งแล้ว', 'Installed') + ' · ' + r.entries.length));
      for (const item of r.entries) {
        const v = item.version,
          line = el('div', '', 'rt-line rt-item'),
          details = el('div', '', 'rt-grow');
        const tags = [item.local ? t('ดาวน์โหลดแล้ว', 'Downloaded') : t('มากับแอป', 'Bundled')];
        if (item.inUse) tags.push(t('กำลังใช้งาน', 'In use'));
        if (r.effective === v) tags.push(t('ค่าเริ่มต้น', 'Default'));
        if (item.update && !checkError) tags.push('↑ ' + item.update);
        details.append(el('strong', v), el('p', tags.join(' · ')));
        line.append(details);
        if (r.selected !== v) line.append(button(t('เลือกใช้', 'Use'), () => change('select', v)));
        const repair = button(t('ดาวน์โหลดใหม่', 'Re-download'), () => change('reinstall', v));
        repair.disabled ||= item.inUse;
        line.append(repair);
        if (item.local) {
          const remove = button(t('ลบ', 'Remove'), () => change('remove', v), 'danger');
          remove.disabled ||= item.inUse || (r.selected === v && !item.bundled);
          line.append(remove);
        }
        host.append(line);
      }
      host.append(
        el(
          'p',
          t(
            'หยุดโปรเจกต์ก่อนดาวน์โหลดทับหรือลบ และเปลี่ยนค่าเริ่มต้นก่อนลบรุ่นที่เลือกไว้ ลบได้เฉพาะสำเนาที่ดาวน์โหลดเอง',
            'Stop projects before replacing or removing a version. Change a pinned default first. Only downloaded copies can be removed.',
          ),
        ),
      );
    }
    async function refresh() {
      if (busy) return;
      try {
        const next = await api.status();
        if (!busy) {
          status = next;
          draw();
        }
      } catch (e) {
        if (!status) host.replaceChildren(message);
        notify(e.message, true);
      }
    }
    async function check(force = false) {
      if (busy || checking) return;
      checking = true;
      checkError = '';
      draw();
      try {
        releases = await api.check(force);
      } catch (e) {
        checkError = t('ตรวจรุ่น Node.js ไม่สำเร็จ · ', 'Node.js check failed · ') + e.message;
      } finally {
        checking = false;
        await refresh();
      }
    }
    return {
      refresh,
      check,
      draw,
      progress({ version, pct }) {
        if (busy) notify(`Node.js ${version} · ${pct}%`);
      },
    };
  };
})();
