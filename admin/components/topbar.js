import { S, fontSizes, fontSize, store, applyPrefs, hashFor, effectiveTheme, skinMeta, themePreference, motionPreference, setTheme, setSkin, preferredSkin } from '../core/state.js';
import { SKINS } from '../core/skins.js';
import { lang, t } from '../core/i18n.js';
import { $, el, icon, toast, dialog } from '../core/dom.js';
import { goTab, renderMain, renderSide, route } from '../core/nav.js';
import { authLogout } from '../core/api.js';
import { openCommandPalette } from './command-palette.js';
import { openChangePasswordModal, setAuthBusy, showAuthChange } from './auth.js';

export function renderTopbar() {
  const theme = effectiveTheme();
  const density = store.get('density', 'normal');
  const curLang = lang();
  const authed = S.auth.authenticated;

  const crumbs = authed ? [
    el('a', { href: '#/' }, icon('server', 13), ' MariaDB'),
    S.db ? [
      el('span', { class: 'sep' }, '›'),
      S.table ? el('a', { href: hashFor(S.db) }, S.db) : el('span', { class: 'cur' }, S.db),
    ] : null,
    S.table ? [
      el('span', { class: 'sep' }, '›'),
      el('span', { class: 'cur' }, S.table),
    ] : null,
  ] : [el('span', { class: 'cur' }, 'JSAMPP DB Studio')];

  const nodes = [
    el('div', { class: 'crumbs' }, crumbs),
    authed ? el('button', { class: 'sm', onclick: openCommandPalette, title: `${t('quick_find')} (Ctrl+K)` },
      icon('search', 13), ' ', t('quick_find'), ' ', el('span', { class: 'kbd' }, 'Ctrl+K')) : null,
    authed ? el('button', { class: 'sm', onclick: () => goTab(S.db, S.table, 'sql'), title: 'SQL Studio' },
      icon('sql', 13), ' SQL') : null,
    el('button', {
      class: 'sm lang-btn',
      title: t('lang_title'),
      onclick: () => {
        store.set('lang', curLang === 'th' ? 'en' : 'th');
        applyPrefs();
        renderTopbar();
        if (authed) { renderSide(); renderMain(); } else { route(); }
      },
    }, icon('globe', 13), ' ', curLang === 'th' ? 'TH' : 'EN'),
    authed ? el('select', {
      class: 'studio-select', value: density, 'aria-label': curLang === 'th' ? 'ความหนาแน่น' : 'Density',
      onchange: e => { store.set('density', e.target.value); applyPrefs(); },
    }, ['normal', 'compact'].map(v => el('option', { value: v }, t('density_' + v)))) : null,
    el('select', {
      class: 'studio-select', value: fontSize(), title: t('font_size'), 'aria-label': t('font_size'),
      onchange: e => { store.set('fontSize', e.target.value); applyPrefs(); },
    }, fontSizes.map(v => el('option', { value: v }, 'Aa · ' + v + '%'))),
    el('div', { class: 'appearance-control' },
      icon(theme === 'dark' ? 'moon' : 'sun', 14),
      el('select', {
        class: 'appearance-select', 'aria-label': curLang === 'th' ? 'โหมดสี' : 'Color mode',
        title: curLang === 'th' ? 'เลือกธีมสว่าง มืด หรือระบบ' : 'Choose light, dark or system',
        value: themePreference(),
        onchange: (e) => { setTheme(e.target.value); renderTopbar(); $('#topbar .appearance-select')?.focus(); },
      }, [['light', 'สว่าง', 'Light'], ['dark', 'มืด', 'Dark'], ['auto', 'ตามระบบ', 'System']].map(([v, th, en]) => el('option', { value: v }, curLang === 'th' ? th : en))),
      el('button', {
        class: 'icon-btn sm appearance-settings', title: curLang === 'th' ? 'ตั้งค่ารูปลักษณ์' : 'Appearance settings',
        'aria-label': curLang === 'th' ? 'ตั้งค่ารูปลักษณ์' : 'Appearance settings',
        onclick: () => openAppearance()
      }, icon('gear', 14))),
    authed ? el('button', { class: 'icon-btn sm', title: t('refresh'), onclick: () => route() }, icon('refresh', 14)) : null,
    authed ? el('button', {
      class: 'sm' + (S.auth.isDefault ? ' warn-btn' : ''),
      title: S.auth.isDefault ? t('change_pass_warn') : t('account_title'),
      onclick: () => openChangePasswordModal(() => renderTopbar()),
    }, icon('key', 13), ' ', t('account')) : null,
    authed ? el('button', {
      class: 'sm logout-btn',
      title: t('logout'),
      onclick: async (event) => {
        const button = event.currentTarget;
        if (button.disabled) return;
        setAuthBusy(button, true, 'signing_out');
        try { await authLogout(); } catch (e) {
          setAuthBusy(button, false, 'logout');
          toast(e.message, true);
          return;
        }
        S.auth = { checked: true, authenticated: false, username: S.auth.username, isDefault: S.auth.isDefault };
        S.dbs = []; S.tables = []; S.schema = null;
        await route();
        showAuthChange('out');
      },
    }, icon('logout', 13), ' ', t('logout')) : null,
  ].filter(Boolean);

  $('#topbar').replaceChildren(...nodes);
}
function openAppearance() {
  const L = (th, en) => lang() === 'th' ? th : en;
  const active = el('p', { class: 'muted', role: 'status' });
  const preview = () => { active.textContent = L('ธีมที่แสดง: ', 'Active theme: ') + skinMeta().id + ' · ' + effectiveTheme(); renderTopbar(); };
  const skins = el('select', {
    value: preferredSkin().id, 'aria-label': L('ธีม', 'Theme'),
    onchange: e => { setSkin(e.target.value); preview(); }
  },
    SKINS.map(s => el('option', { value: s.id }, lang() === 'th' ? s.th : s.en)));
  const motion = el('select', {
    value: motionPreference(), 'aria-label': L('แอนิเมชัน', 'Motion'),
    onchange: e => { store.set('motion', e.target.value); applyPrefs(); }
  },
    [['full', 'ลื่นไหล', 'Full'], ['calm', 'ลดการเคลื่อนไหว', 'Reduced'], ['off', 'ปิด', 'Off']].map(([v, th, en]) => el('option', { value: v }, L(th, en))));
  const reset = el('button', { onclick: () => { store.set('skin', 'macos'); setTheme('light'); store.set('motion', 'full'); applyPrefs(); skins.value = 'macos'; motion.value = 'full'; preview(); } }, L('คืนค่า macOS Light', 'Reset to macOS Light'));
  const dlg = dialog(L('รูปลักษณ์', 'Appearance'), el('div', { class: 'appearance-form' },
    el('label', {}, L('ธีม', 'Theme'), skins), active, el('label', {}, L('แอนิเมชัน', 'Motion'), motion)), [reset]);
  preview();
  dlg.addEventListener('close', () => $('#topbar .appearance-settings')?.focus());
}
