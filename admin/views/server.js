import { S, enc, go, hashFor } from '../core/state.js';
import { PRIV_LIST, TABLE_PRIVS } from '../core/constants.js';
import { t } from '../core/i18n.js';
import { el, put, svg, dialog, fmtBytes, fmtNum, fmtUptime, guard, toast } from '../core/dom.js';
import { api, loadDbs, runSql } from '../core/api.js';
import { qi, strLit } from '../core/sql-utils.js';
import { goTab, renderMain, renderSide, route } from '../core/nav.js';
import { dataTable, inspectValueModal } from '../components/data-table.js';

function sparklineSvg(seriesList, maxVal, unit) {
  const W = 400, H = 105, PAD = 8;
  const max = Math.max(maxVal || 1, ...seriesList.flatMap((s) => s.data), 1);
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
  for (let i = 0; i <= 3; i++) {
    const y = PAD + ((H - PAD * 2) * i) / 3;
    g.append(svg('line', { x1: 0, y1: y, x2: W, y2: y, stroke: 'currentColor', 'stroke-opacity': 0.1, 'stroke-dasharray': '3,3' }));
  }
  seriesList.forEach((s) => {
    if (s.data.length < 2) return;
    const pts = s.data.map((v, i) => `${((i / Math.max(1, s.data.length - 1)) * W).toFixed(1)},${(H - PAD - (v / max) * (H - PAD * 2)).toFixed(1)}`);
    g.append(svg('polyline', { fill: 'none', stroke: s.color, 'stroke-width': 2.2, points: pts.join(' ') }));
  });
  g.append(svg('text', { x: 4, y: 14, fill: 'currentColor', opacity: 0.55, 'font-size': 11 }, `Max: ${max.toFixed(1)} ${unit || ''}`));
  return g;
}

function passwordDialog({user,host}) {
  const field = label => el('input',{type:'password',autocomplete:'new-password',placeholder:label,'aria-label':label});
  const pw=field('รหัสผ่านใหม่'), repeat=field('ยืนยันรหัสผ่านใหม่');
  const error=el('p',{role:'alert'});
  const save=el('button',{class:'primary',onclick:async()=>{
    if (!pw.value.trim() || pw.value!==repeat.value) { error.textContent='กรอกรหัสผ่านทั้งสองช่องให้ตรงกัน'; return; }
    save.disabled=true;
    try {
      await api('user/password',{user,host,password:pw.value});
      dlg.close(); toast('เปลี่ยนรหัสผ่านแล้ว');
    } catch(e) { error.textContent=e.message; } finally { save.disabled=false; }
  }},'บันทึกรหัสผ่าน');
  const dlg=dialog('เปลี่ยนรหัสผ่าน · '+user+'@'+host,el('div',{class:'access-grid'},
    el('p',{},'หากแอปใช้บัญชีนี้ ต้องอัปเดตรหัสผ่านในแอปด้วย'),pw,repeat,error),[save]);
}

async function scopeDialog({user,host}) {
  const [publicGrants,current]=await Promise.all([api('user/public'),api('user/grants?user='+enc(user)+'&host='+enc(host))]);
  const mode=el('select',{'aria-label':'ขอบเขตข้อมูล'},
    el('option',{value:'selected'},'อ่านเฉพาะฐานข้อมูลหรือตารางที่เลือก'),
    el('option',{value:'all'},'อ่านทุกฐานข้อมูลที่มีอยู่ ยกเว้นฐานข้อมูลระบบ'),
    el('option',{value:'none'},'ถอนสิทธิ์โดยตรงทั้งหมด'));
  const dbs=S.dbs.filter(d=>!d.system);
  const choices=dbs.map(({name:db})=>{
    const whole=el('input',{type:'checkbox'});
    const list=el('div',{class:'access-tables'});
    const checks=[];
    const detail=el('details',{},el('summary',{},'เลือกตาราง'),list);
    let loaded=false;
    detail.ontoggle=async()=>{
      if (!detail.open || loaded) return;
      loaded=true; list.textContent='กำลังโหลด…';
      try{
        const tables=await api('tables?db='+enc(db));
        list.textContent=tables.length?'':'ยังไม่มีตาราง';
        for (const {name} of tables) {
          const cb=el('input',{type:'checkbox'});
          checks.push({name,cb});
          list.append(el('label',{},cb,' ',name));
        }
      }catch(e){list.textContent=e.message;loaded=false;}
    };
    whole.onchange=()=>{detail.hidden=whole.checked;};
    const row=el('div',{class:'access-db'},el('label',{},whole,' ',el('strong',{},db),' · ทั้งฐานข้อมูล'),detail);
    return {row,read:()=>({db,tables:whole.checked?null:checks.filter(t=>t.cb.checked).map(t=>t.name)})};
  });
  const grid=el('div',{class:'access-list'},choices.map(c=>c.row));
  mode.onchange=()=>{grid.hidden=mode.value!=='selected';};
  const error=el('p',{role:'alert'});
  const save=el('button',{class:'primary',onclick:async()=>{
    const scope=mode.value;
    const selection=choices.map(c=>c.read()).filter(c=>c.tables===null||c.tables.length);
    if(scope==='selected'&&!selection.length){error.textContent='เลือกอย่างน้อยหนึ่งฐานข้อมูลหรือตาราง';return;}
    const summary=scope==='selected'?selection.map(s=>s.db+' · '+(s.tables?.join(', ')||'ทุกตาราง')).join('\n'):mode.selectedOptions[0].textContent;
    if(!confirm('แทนที่สิทธิ์โดยตรงทั้งหมดของ '+user+'@'+host+' รวมถึงสิทธิ์เขียนเดิม?\n'+summary+'\nสิทธิ์ PUBLIC ยังมีผลตามเดิม'))return;
    save.disabled=true;
    try{
      await api('user/scope',{user,host,scope,selection,confirmReplace:true,publicGrants});
      dlg.close();toast('บันทึกแล้ว ให้เชื่อมต่อ MariaDB ใหม่เพื่อใช้สิทธิ์ล่าสุด');
    }catch(e){error.textContent=e.message;}finally{save.disabled=false;}
  }},'แทนที่สิทธิ์เดิม');
  const inherited=publicGrants.filter(g=>!/^GRANT USAGE ON /i.test(g));
  const dlg=dialog('ขอบเขตการอ่าน · '+user+'@'+host,el('div',{class:'access-grid'},
    el('details',{},el('summary',{},'ดูสิทธิ์เดิม'),el('pre',{class:'code'},current.join('\n'))),
    el('p',{},'การบันทึกจะแทนที่สิทธิ์โดยตรงเดิมทั้งหมด แอปที่ใช้บัญชีนี้อาจเขียนข้อมูลไม่ได้'),
    inherited.length?el('div',{class:'access-warning'},el('strong',{},'ข้อยกเว้นจาก PUBLIC'),
      el('p',{},'ทุกบัญชียังคงมีสิทธิ์ส่วนกลางต่อไปนี้ รวมถึงสิทธิ์เขียนที่ระบุ แม้เลือกถอนสิทธิ์ทั้งหมด'),
      el('pre',{},inherited.join('\n'))):null,
    mode,grid,el('small',{},'เมื่อเลือกทั้งฐานข้อมูล จะรวมตารางที่จะสร้างในฐานนั้นด้วย ฐานข้อมูลใหม่ต้องกำหนดสิทธิ์เพิ่มเติม'),error),[save],true);
}

function privilegeDialog(u, onDone) {
  let tab = 'global';
  const body = el('div', {});
  const tabsBar = el('div', { class: 'tabs' },
    [['global', 'Global & DB'], ['table', 'Table & Column'], ['account', 'Account & Limits']].map(([id, lbl]) =>
      el('button', { class: 'tab' + (id === tab ? ' on' : ''), onclick: () => { tab = id; render(); } }, lbl)));

  const render = () => {
    [...tabsBar.children].forEach((b, idx) => b.classList.toggle('on', ['global', 'table', 'account'][idx] === tab));
    body.replaceChildren();
    if (tab === 'global') {
      const grantsBox = el('pre', { class: 'code' }, 'Loading…');
      const loadGrants = () => api(`user/grants?user=${enc(u.user)}&host=${enc(u.host)}`)
        .then((g) => { grantsBox.textContent = g.join('\n'); })
        .catch((e) => { grantsBox.textContent = e.message; });
      loadGrants();
      const dbSel = el('select', {}, S.dbs.filter((d) => !d.system).map((d) => el('option', { value: d.name }, d.name)));
      const all = el('input', { type: 'checkbox' });
      const boxes = PRIV_LIST.map((p) => ({ p, cb: el('input', { type: 'checkbox' }) }));
      const picked = () => (all.checked ? ['ALL PRIVILEGES'] : boxes.filter((b) => b.cb.checked).map((b) => b.p));
      const apply = (revoke) => guard(async () => {
        const privileges = picked();
        if (!privileges.length) throw new Error('Select at least 1 privilege');
        await api('user/grant', { user: u.user, host: u.host, db: dbSel.value, privileges, revoke });
        toast('Updated');
        await loadGrants();
      });
      put(body, el('h3', {}, 'SHOW GRANTS'), grantsBox,
        u.protected ? el('p', { class: 'muted' }, 'Protected system account') : [
          el('div', { class: 'bar' }, dbSel),
          el('label', {}, all, ' ALL PRIVILEGES'),
          el('div', { class: 'privs' }, boxes.map((b) => el('label', {}, b.cb, ' ' + b.p))),
          el('div', { class: 'bar' },
            el('button', { class: 'primary', onclick: () => apply(false) }, 'Grant'),
            el('button', { class: 'link danger', onclick: () => apply(true) }, 'Revoke')),
        ]);
    } else if (tab === 'table') {
      if (u.protected) { put(body, el('p', { class: 'muted' }, 'Protected')); return; }
      const dbSel = el('select', {}, S.dbs.filter((d) => !d.system).map((d) => el('option', { value: d.name }, d.name)));
      const tblSel = el('select', {}), colSel = el('select', { multiple: true, size: 4 });
      const tBoxes = TABLE_PRIVS.map((p) => ({ p, cb: el('input', { type: 'checkbox' }) }));
      const loadCols = () => guard(async () => {
        if (!dbSel.value || !tblSel.value) { colSel.replaceChildren(); return; }
        const st = await api(`structure?db=${enc(dbSel.value)}&table=${enc(tblSel.value)}`);
        colSel.replaceChildren(...st.columns.map((c) => el('option', { value: c.name }, c.name)));
      });
      const loadTbls = () => guard(async () => {
        if (!dbSel.value) return;
        const ts = await api('tables?db=' + enc(dbSel.value));
        tblSel.replaceChildren(...ts.map((tb) => el('option', { value: tb.name }, tb.name)));
        await loadCols();
      });
      dbSel.addEventListener('change', loadTbls);
      tblSel.addEventListener('change', loadCols);
      loadTbls();
      const applyTbl = (revoke) => guard(async () => {
        const privs = tBoxes.filter((x) => x.cb.checked).map((x) => x.p);
        if (!privs.length || !dbSel.value || !tblSel.value) throw new Error('Select database, table & privileges');
        const columns = [...colSel.selectedOptions].map(o=>o.value);
        await api('user/grant',{user:u.user,host:u.host,db:dbSel.value,table:tblSel.value,columns,privileges:privs,revoke});
        toast('Updated');
      });
      put(body, el('div', { class: 'bar' }, dbSel, tblSel), colSel,
        el('div', { class: 'privs' }, tBoxes.map((b) => el('label', {}, b.cb, ' ' + b.p))),
        el('div', { class: 'bar' },
          el('button', { class: 'primary', onclick: () => applyTbl(false) }, 'Grant'),
          el('button', { class: 'link danger', onclick: () => applyTbl(true) }, 'Revoke')));
    } else {
      if (u.protected) { put(body, el('p', { class: 'muted' }, 'Protected')); return; }
      const newName = el('input', { value: u.user }), newHost = el('input', { value: u.host });
      const qph = el('input', { type: 'number', min: 0, value: '0' });
      const uph = el('input', { type: 'number', min: 0, value: '0' });
      const cph = el('input', { type: 'number', min: 0, value: '0' });
      const muc = el('input', { type: 'number', min: 0, value: '0' });
      const cloneU = el('input', { placeholder: 'New user' });
      const cloneP = el('input', { type: 'password', placeholder: 'Password' });
      put(body,
        el('h3', {}, 'Rename'),
        el('div', { class: 'bar' }, newName, '@', newHost, el('button', {
          onclick: () => guard(async () => {
            await api('user/rename',{user:u.user,host:u.host,newName:newName.value.trim(),newHost:newHost.value.trim()});
            u.user = newName.value.trim();
            u.host = newHost.value.trim();
            toast('Renamed');
          }),
        }, 'Rename')),
        el('h3', {}, 'Account Lock'),
        el('div', { class: 'bar' },
          el('button', { onclick: () => guard(async () => { await api('user/lock',{user:u.user,host:u.host,lock:true}); toast('Locked'); }) }, 'LOCK'),
          el('button', { onclick: () => guard(async () => { await api('user/lock',{user:u.user,host:u.host,lock:false}); toast('Unlocked'); }) }, 'UNLOCK')),
        el('h3', {}, 'Resource Limits'),
        el('div', { class: 'bar' },
          el('label', {}, 'Q/h ', qph), el('label', {}, 'U/h ', uph), el('label', {}, 'C/h ', cph), el('label', {}, 'MaxConn ', muc),
          el('button', {
            class: 'primary',
            onclick: () => guard(async () => {
              await api('user/limits',{user:u.user,host:u.host,qph:+qph.value,uph:+uph.value,cph:+cph.value,muc:+muc.value});
              toast('Saved');
            }),
          }, t('save'))),
        el('h3', {}, 'Clone User'),
        el('div', { class: 'bar' }, cloneU, cloneP, el('button', {
          onclick: () => guard(async () => {
            if (!cloneU.value.trim()) throw new Error('Username required');
            const grants = await api(`user/grants?user=${enc(u.user)}&host=${enc(u.host)}`);
            await api('user/create', { user: cloneU.value.trim(), host: u.host, password: cloneP.value, privileges: 'NONE' });
            const oldLit = `${strLit(u.user)}@${strLit(u.host)}`;
            const newLit = `${strLit(cloneU.value.trim())}@${strLit(u.host)}`;
            for (const g of grants) {
              if (!/^GRANT USAGE ON \*\.\*/i.test(g)) {
                await runSql(g.replaceAll(oldLit, newLit), '');
              }
            }
            toast('Cloned');
          }),
        }, 'Clone')));
    }
  };

  render();
  const dlg = dialog(`${u.user}@${u.host}`, el('div', {}, tabsBar, el('div', { style: 'margin-top:12px;' }, body)), [], true);
  dlg.addEventListener('close', onDone || (() => { }));
}

export const serverViews = {
  async databases(box) {
    const [colls, srv] = await Promise.all([api('collations').catch(() => ['utf8mb4_unicode_ci']), api('server').catch(() => null)]);
    const totalSize = S.dbs.reduce((a, d) => a + (Number(d.size) || 0), 0);
    const totalTables = S.dbs.reduce((a, d) => a + (Number(d.tables) || 0), 0);
    const userDbs = S.dbs.filter((d) => !d.system);

    const name = el('input', { placeholder: t('db_new_ph') });
    const coll = el('select', { value: 'utf8mb4_unicode_ci' }, colls.map((c) => el('option', { value: c }, c)));
    const createBtn = el('button', {
      class: 'primary',
      onclick: () => guard(async () => {
        if (!name.value.trim()) throw new Error('Database name required');
        await api('db/create', { name: name.value.trim(), collation: coll.value });
        toast('Created');
        go(name.value.trim());
      }),
    }, t('db_create'));

    const kpis = el('div', { class: 'kpi-grid' },
      el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, t('db_yours')), el('span', { class: 'kpi-val' }, userDbs.length), el('span', { class: 'kpi-sub' }, `Total ${S.dbs.length}`)),
      el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, t('db_tables_all')), el('span', { class: 'kpi-val' }, fmtNum(totalTables)), el('span', { class: 'kpi-sub' }, fmtBytes(totalSize))),
      srv?.status ? [
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'MariaDB'), el('span', { class: 'kpi-val', style: 'font-size:1rem;' }, srv.version), el('span', { class: 'kpi-sub' }, `:${srv.port} · ${fmtUptime(srv.status.Uptime)}`)),
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'Connections / Queries'), el('span', { class: 'kpi-val' }, `${srv.status.Threads_connected} conn`), el('span', { class: 'kpi-sub' }, `${fmtNum(srv.status.Questions)} queries`)),
      ] : null);

    const filter = el('input', { type: 'search', placeholder: t('db_filter') });
    const tbody = el('tbody', {});
    const drawRows = () => {
      const q = filter.value.toLowerCase().trim();
      tbody.replaceChildren(...S.dbs.filter((d) => !q || d.name.toLowerCase().includes(q)).map((d) => el('tr', {},
        el('td', {}, el('a', { href: hashFor(d.name), style: 'font-weight:700;' }, d.name), d.system ? el('span', { class: 'badge', style: 'margin-left:6px;' }, 'sys') : null),
        el('td', {}, d.collation),
        el('td', { class: 'num' }, fmtNum(d.tables)),
        el('td', { class: 'num' }, fmtBytes(d.size)),
        el('td', { class: 'act' },
          el('button', { class: 'link', onclick: () => goTab(d.name, null, 'tables') }, t('open')),
          el('button', { class: 'link', onclick: () => goTab(d.name, null, 'io') }, t('export')),
          d.system ? null : el('button', {
            class: 'link danger',
            onclick: () => guard(async () => {
              if (!confirm(`Drop database '${d.name}'?`)) return;
              await api('db/drop', { name: d.name });
              toast('Dropped');
              await route();
            }),
          }, t('delete'))))));
    };
    filter.addEventListener('input', drawRows);
    drawRows();

    put(box, kpis,
      el('div', { class: 'bar' }, name, coll, createBtn, el('span', { class: 'grow' }), filter),
      el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Database', 'Collation', t('col_tbl'), t('col_size'), t('col_act')].map((x) => el('th', {}, x)))),
        tbody)));
  },

  async monitor(box) {
    const MAX_PTS = 30;
    const hist = { qps: [], conn: [], running: [], rx: [], tx: [], read: [], write: [] };
    let prev = null, prevTs = 0, paused = false, busy = false, intervalMs = 2000;
    const grid = el('div', { class: 'chart-grid' });
    const procBox = el('div', {});

    const tick = async () => {
      if (!box.isConnected || document.hidden) return;
      if (paused || busy) return;
      busy = true;
      try {
        const vars = "('Questions','Threads_connected','Threads_running','Bytes_received','Bytes_sent','Innodb_rows_read','Innodb_rows_inserted','Innodb_rows_updated','Innodb_rows_deleted')";
        const [stRes, prRes] = await Promise.all([runSql(`SHOW GLOBAL STATUS WHERE Variable_name IN ${vars}`, ''), api('processlist')]);
        if (!box.isConnected) return;
        const now = Date.now();
        const cur = Object.fromEntries((stRes.results[0]?.rows || []).map(([k, v]) => [k, Number(v)]));
        const dt = prev ? Math.max(0.2, (now - prevTs) / 1000) : 1;
        const push = (arr, v) => { arr.push(Math.max(0, v)); if (arr.length > MAX_PTS) arr.shift(); };
        if (prev) {
          push(hist.qps, (cur.Questions - prev.Questions) / dt);
          push(hist.rx, (cur.Bytes_received - prev.Bytes_received) / dt / 1024);
          push(hist.tx, (cur.Bytes_sent - prev.Bytes_sent) / dt / 1024);
          push(hist.read, (cur.Innodb_rows_read - prev.Innodb_rows_read) / dt);
          push(hist.write, ((cur.Innodb_rows_inserted - prev.Innodb_rows_inserted) + (cur.Innodb_rows_updated - prev.Innodb_rows_updated) + (cur.Innodb_rows_deleted - prev.Innodb_rows_deleted)) / dt);
        }
        push(hist.conn, cur.Threads_connected);
        push(hist.running, cur.Threads_running);
        prev = cur;
        prevTs = now;
        const last = (a) => (a.length ? a[a.length - 1] : 0);

        grid.replaceChildren(
          el('div', { class: 'chart-card' }, el('div', { class: 'chart-head' }, el('strong', {}, 'Queries/s'), el('span', { class: 'badge' }, `${last(hist.qps).toFixed(1)} /s`)), sparklineSvg([{ data: hist.qps, color: '#2563eb' }], 5, 'q/s')),
          el('div', { class: 'chart-card' }, el('div', { class: 'chart-head' }, el('strong', {}, 'Connections (Conn / Run)'), el('span', { class: 'badge' }, `${cur.Threads_connected} / ${cur.Threads_running}`)), sparklineSvg([{ data: hist.conn, color: '#16a34a' }, { data: hist.running, color: '#f59e0b' }], 5, 'conn')),
          el('div', { class: 'chart-card' }, el('div', { class: 'chart-head' }, el('strong', {}, 'Network (KB/s)'), el('span', { class: 'badge' }, `↓${last(hist.rx).toFixed(1)} ↑${last(hist.tx).toFixed(1)}`)), sparklineSvg([{ data: hist.rx, color: '#06b6d4' }, { data: hist.tx, color: '#ec4899' }], 10, 'KB/s')),
          el('div', { class: 'chart-card' }, el('div', { class: 'chart-head' }, el('strong', {}, 'InnoDB Rows (Read / Write)'), el('span', { class: 'badge' }, `R:${last(hist.read).toFixed(0)} W:${last(hist.write).toFixed(0)}`)), sparklineSvg([{ data: hist.read, color: '#8b5cf6' }, { data: hist.write, color: '#ef4444' }], 10, 'rows/s'))
        );

        const active = prRes.filter((r) => r[4] !== 'Sleep');
        procBox.replaceChildren(
          el('h2', {}, `Active Threads (${active.length} / ${prRes.length})`),
          active.length ? dataTable(['Id', 'User', 'Host', 'db', 'Command', 'Time', 'State', 'Info'], active) : el('p', { class: 'muted' }, 'Idle')
        );
      } finally {
        busy = false;
      }
    };

    const pauseBtn = el('button', { class: 'primary', onclick: () => { paused = !paused; pauseBtn.textContent = paused ? '▶ Resume' : '⏸ Pause'; } }, '⏸ Pause');
    const rateSel = el('select', {
      value: '2000',
      onchange: (e) => {
        intervalMs = Number(e.target.value);
        clearInterval(S.timer);
        S.timer = setInterval(() => guard(tick), intervalMs);
      },
    }, [1000, 2000, 5000].map((ms) => el('option', { value: String(ms) }, `${ms / 1000}s`)));

    put(box, el('div', { class: 'bar' }, pauseBtn, rateSel), grid, procBox);
    await tick();
    if (box.isConnected) S.timer = setInterval(() => guard(tick), intervalMs);
  },

  async status(box) {
    const [stRes, varRes] = await Promise.all([
      runSql('SHOW GLOBAL STATUS', ''),
      runSql("SHOW GLOBAL VARIABLES WHERE Variable_name IN ('max_connections','innodb_buffer_pool_size','tmp_table_size','max_heap_table_size')", ''),
    ]);
    const stRows = stRes.results[0]?.rows || [];
    const st = Object.fromEntries(stRows.map(([k, v]) => [k, Number(v) || 0]));
    const vr = Object.fromEntries((varRes.results[0]?.rows || []).map(([k, v]) => [k, v]));
    const bpHit = st.Innodb_buffer_pool_read_requests ? (1 - st.Innodb_buffer_pool_reads / st.Innodb_buffer_pool_read_requests) * 100 : 100;
    const tmpDiskPct = st.Created_tmp_tables ? (st.Created_tmp_disk_tables / st.Created_tmp_tables) * 100 : 0;
    const connPct = Number(vr.max_connections) ? (st.Max_used_connections / Number(vr.max_connections)) * 100 : 0;

    const advice = [
      { level: bpHit >= 98 ? 'ok' : bpHit >= 90 ? 'warn' : 'err', title: `InnoDB Buffer Pool Hit: ${bpHit.toFixed(2)}%`, desc: bpHit >= 98 ? 'Optimal memory hit ratio' : 'Consider increasing innodb_buffer_pool_size' },
      { level: st.Slow_queries === 0 ? 'ok' : 'warn', title: `Slow Queries: ${fmtNum(st.Slow_queries)}`, desc: st.Slow_queries === 0 ? 'No slow queries detected' : 'Inspect slow queries & indexes' },
      { level: tmpDiskPct < 25 ? 'ok' : 'warn', title: `Temp Tables on Disk: ${tmpDiskPct.toFixed(1)}%`, desc: tmpDiskPct < 25 ? 'Mostly in-memory' : 'Consider increasing tmp_table_size' },
      { level: connPct < 75 ? 'ok' : 'warn', title: `Peak Connections: ${st.Max_used_connections} / ${vr.max_connections || '?'} (${connPct.toFixed(1)}%)`, desc: connPct < 75 ? 'Healthy headroom' : 'Approaching max_connections' },
    ];

    const filter = el('input', { type: 'search', placeholder: 'Filter status variable…' });
    const cat = el('select', {}, ['ALL', 'Innodb', 'Com_', 'Handler_', 'Threads_', 'Bytes_', 'Created_tmp'].map((c) => el('option', { value: c }, c)));
    const tblOut = el('div', {});
    const draw = () => {
      const q = filter.value.toLowerCase(), c = cat.value;
      const rows = stRows.filter(([k]) => (c === 'ALL' || k.startsWith(c)) && (!q || k.toLowerCase().includes(q)));
      tblOut.replaceChildren(dataTable(['Variable', 'Value'], rows), el('p', { class: 'muted' }, `${rows.length} items`));
    };
    filter.addEventListener('input', draw);
    cat.addEventListener('change', draw);
    draw();

    put(box,
      el('h2', {}, 'Advisor'),
      el('div', { class: 'adv-grid' }, advice.map((a) => el('div', { class: 'adv-card ' + a.level }, el('strong', {}, a.title), el('p', { style: 'margin-top:4px;font-size:0.78125rem;' }, a.desc)))),
      el('h2', {}, 'SHOW GLOBAL STATUS'),
      el('div', { class: 'bar' }, filter, cat),
      tblOut);
  },

  async users(box) {
    const list = await api('users');
    const user = el('input', { placeholder: 'Username' }), host = el('input', { value: 'localhost' }), pw = el('input', { type: 'password', placeholder: 'Password' });
    const mode = el('select', {}, el('option', { value: 'create' }, 'Create DB with same name'), el('option', { value: 'existing' }, 'Existing DB'), el('option', { value: 'none' }, 'No privileges'));
    const dbSel = el('select', {}, S.dbs.filter((d) => !d.system).map((d) => el('option', { value: d.name }, d.name)));
    const priv = el('select', {}, el('option', { value: 'READ' }, 'อ่านอย่างเดียว'), el('option', { value: 'ALL' }, 'ทุกสิทธิ์ในฐานนี้'));

    const rows = list.map((u) => el('tr', {},
      el('td', {}, el('strong', {}, u.user)),
      el('td', {}, u.host),
      el('td', { class: 'act' },
        u.protected ? el('span', { class: 'badge' }, 'ระบบ · ล็อก') : [
          el('button',{class:'link',onclick:()=>guard(()=>scopeDialog(u))},'ขอบเขตการอ่าน'),
          el('button',{class:'link',onclick:()=>privilegeDialog(u,()=>renderMain())},'แก้ไขสิทธิ์'),
          el('button',{class:'link',onclick:()=>passwordDialog(u)},'เปลี่ยนรหัสผ่าน'),
          el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Drop ${u.user}@${u.host}?`)) return; await api('user/drop', { user: u.user, host: u.host }); toast('Dropped'); renderMain(); }) }, t('delete')),
        ])));

    put(box,
      el('h2', {}, 'สร้างผู้ใช้ MariaDB'),
      el('p',{class:'muted'},'สิทธิ์นี้ใช้กับการเชื่อมต่อ MariaDB โดยตรง บัญชีเข้าสู่ DB Studio จัดการแยกกัน'),
      el('div', { class: 'bar' }, user, host, pw),
      el('div', { class: 'bar' }, mode, dbSel, priv, el('button', {
        class: 'primary',
        onclick: () => guard(async () => {
          const body = { user: user.value.trim(), host: host.value.trim() || 'localhost', password: pw.value, privileges: mode.value === 'none' ? 'NONE' : priv.value };
          if (mode.value === 'create') body.createDb = true;
          else if (mode.value === 'existing') body.db = dbSel.value;
          await api('user/create', body);
          toast('Created');
          await loadDbs();
          renderSide();
          renderMain();
        }),
      }, 'Create')),
      el('h2', {}, `Users (${list.length})`),
      el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ['User', 'Host', t('col_act')].map((x) => el('th', {}, x)))), el('tbody', {}, rows))));
  },

  async process(box) {
    const holder = el('div', {}), filter = el('input', { type: 'search', placeholder: 'Filter…' });
    let cachedRows = [];
    const paint = () => {
      const q = filter.value.toLowerCase();
      const rows = cachedRows.filter((r) => !q || r.some((v) => String(v ?? '').toLowerCase().includes(q)));
      holder.replaceChildren(dataTable(['Id', 'User', 'Host', 'db', 'Command', 'Time', 'State', 'Info'], rows, {
        rowActions: (i) => [
          rows[i][7] ? el('button', { class: 'link', onclick: () => inspectValueModal(`Process #${rows[i][0]}`, String(rows[i][7])) }, 'SQL') : null,
          el('button', { class: 'link', onclick: () => guard(async () => { await runSql(`KILL QUERY ${Number(rows[i][0])}`, ''); toast('Killed query'); await draw(); }) }, 'Kill Query'),
          el('button', { class: 'link danger', onclick: () => guard(async () => { if (!confirm(`Kill ${rows[i][0]}?`)) return; await api('process/kill', { id: rows[i][0] }); toast('Killed'); await draw(); }) }, 'Kill'),
        ],
      }));
    };
    let drawing = false;
    const draw = async () => { if(drawing || !box.isConnected) return; drawing=true; try { const rows=await api('processlist'); if(box.isConnected){cachedRows=rows;paint();} } finally {drawing=false;} };
    filter.addEventListener('input', paint);
    const auto = el('input', { type: 'checkbox', onchange: (e) => { clearInterval(S.timer); S.timer = e.target.checked ? setInterval(() => guard(draw), 3000) : null; } });
    put(box, el('div', { class: 'bar' }, el('button', { class: 'primary', onclick: () => guard(draw) }, t('refresh')), filter, el('label', {}, auto, ' Auto 3s')), holder);
    await draw();
  },

  async server(box) {
    const [d, plugRes] = await Promise.all([api('server'), runSql('SHOW PLUGINS', '').catch(() => ({ results: [{ rows: [] }] }))]);
    const plugins = plugRes.results[0]?.rows || [];
    const filter = el('input', { type: 'search', placeholder: 'Filter variables…' });
    const out = el('div', {});
    const draw = () => {
      const q = filter.value.toLowerCase();
      const rows = d.variables.filter((v) => v[0].toLowerCase().includes(q)).slice(0, 350);
      out.replaceChildren(dataTable(['Variable', 'Value'], rows, {
        rowActions: (i) => el('button', {
          class: 'link',
          onclick: () => {
            const [k, v] = rows[i];
            const inp = el('input', { value: String(v ?? ''), style: 'width:100%' });
            const dlg = dialog(`SET GLOBAL ${k}`, inp, [el('button', {
              class: 'primary',
              onclick: () => guard(async () => {
                const raw = inp.value.trim();
                const val = /^-?\d+(\.\d+)?$/.test(raw) || /^(ON|OFF|TRUE|FALSE)$/i.test(raw) ? raw : strLit(raw);
                await runSql(`SET GLOBAL ${qi(k)} = ${val}`, '');
                rows[i][1] = raw;
                dlg.close();
                toast('Saved');
                draw();
              }),
            }, t('save'))]);
          },
        }, t('edit')),
      }));
    };
    filter.addEventListener('input', draw);
    draw();

    put(box,
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'Version'), el('span', { class: 'kpi-val', style: 'font-size:1rem;' }, d.version), el('span', { class: 'kpi-sub' }, `Port ${d.port}`)),
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'Uptime'), el('span', { class: 'kpi-val', style: 'font-size:1rem;' }, fmtUptime(d.status.Uptime)), el('span', { class: 'kpi-sub' }, `Threads: ${d.status.Threads_connected}`)),
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'Questions'), el('span', { class: 'kpi-val' }, fmtNum(d.status.Questions)), el('span', { class: 'kpi-sub' }, `Slow: ${d.status.Slow_queries}`)),
        el('div', { class: 'kpi-card' }, el('span', { class: 'kpi-label' }, 'Traffic'), el('span', { class: 'kpi-val', style: 'font-size:0.9375rem;' }, `${fmtBytes(d.status.Bytes_received)} / ${fmtBytes(d.status.Bytes_sent)}`))),
      el('h2', {}, 'Engines'), dataTable(['Engine', 'Support', 'Comment'], d.engines),
      el('h2', {}, 'Charsets'), dataTable(['Charset', 'Description', 'Default collation', 'Maxlen'], d.charsets),
      plugins.length ? [el('h2', {}, 'Plugins'), dataTable(['Name', 'Status', 'Type', 'Library', 'License'], plugins)] : null,
      el('h2', {}, 'Variables'), el('div', { class: 'bar' }, filter), out);
  },
};