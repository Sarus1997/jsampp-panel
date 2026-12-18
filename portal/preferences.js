import {
  applyPrefs, effectiveTheme, loadSharedPrefs, motionPreference, preferredSkin,
  setSkin, setTheme, skinMeta, store, themePreference,
} from '/jsadmin/core/state.js';
import { SKINS } from '/jsadmin/core/skins.js';
import { lang, t } from '/jsadmin/core/i18n.js';
import { icon } from '/jsadmin/core/dom.js';

const settings = document.getElementById('appearance');
const language = document.getElementById('language');
const density = document.getElementById('density');
const mode = document.getElementById('color-mode');
const gear = document.getElementById('appearance-open');
const fields = settings.querySelectorAll('select');
const labels = [...document.querySelectorAll('[data-en]')].map(element => ({
  element, th: element.textContent, en: element.dataset.en,
}));

function options(select, choices, value) {
  select.replaceChildren(...choices.map(([key, label]) => new Option(label, key)));
  select.value = value;
}

function update() {
  applyPrefs();
  const previous = window.__lang;
  window.__lang = lang();
  for (const { element, th, en } of labels) element.textContent = L(th, en);
  const search = document.getElementById('search');
  search.placeholder = L('ค้นหาโปรเจกต์…', 'Search projects…');
  search.setAttribute('aria-label', search.placeholder);
  document.querySelector('.metrics').setAttribute('aria-label', L('สถานะ', 'Status'));
  for (const close of document.querySelectorAll('[data-close]')) {
    if (close.textContent === '✕') close.setAttribute('aria-label', L('ปิด', 'Close'));
  }
  const compact = store.get('density', 'normal') === 'compact';
  language.replaceChildren(icon('globe'), lang().toUpperCase());
  language.title = t('lang_title');
  density.textContent = t(compact ? 'density_compact' : 'density_normal');
  density.setAttribute('aria-pressed', String(compact));
  const modes = [
    ['light', L('สว่าง', 'Light')],
    ['dark', L('มืด', 'Dark')],
    ['auto', L('ตามระบบ', 'System')],
  ];
  mode.setAttribute('aria-label', L('โหมดสี', 'Color mode'));
  options(mode, modes, themePreference());
  document.getElementById('mode-icon').replaceChildren(icon(effectiveTheme() === 'dark' ? 'moon' : 'sun'));
  gear.title = L('ตั้งค่ารูปลักษณ์', 'Appearance settings');
  gear.setAttribute('aria-label', gear.title);
  const skin = skinMeta();
  document.getElementById('current-skin').textContent =
    L('ธีมที่แสดง ', 'Active theme · ') + L(skin.th, skin.en) + ' · ' +
    modes.find(([key]) => key === effectiveTheme())[1];
  const choices = {
    skin: [SKINS.map(s => [s.id, L(s.th, s.en)]), preferredSkin().id],
    theme: [modes, themePreference()],
    lang: [[['th', 'ไทย'], ['en', 'English']], lang()],
    density: [[['normal', L('ปกติ', 'Normal')], ['compact', L('กระชับ', 'Compact')]], compact ? 'compact' : 'normal'],
    motion: [[['full', L('ลื่นไหล', 'Full')], ['calm', L('ลดการเคลื่อนไหว', 'Reduced')], ['off', L('ปิด', 'Off')]], motionPreference()],
  };
  for (const select of fields) options(select, ...choices[select.name]);
  if (previous !== window.__lang) refreshLanguage();
}

function change(key, value) {
  if (key === 'skin') setSkin(value);
  else if (key === 'theme') setTheme(value);
  else store.set(key, value);
  update();
}

gear.append(icon('gear', 16));
gear.onclick = () => settings.showModal();
language.onclick = () => change('lang', lang() === 'th' ? 'en' : 'th');
density.onclick = () => change('density', store.get('density') === 'compact' ? 'normal' : 'compact');
mode.onchange = () => change('theme', mode.value);
for (const select of fields) select.onchange = () => change(select.name, select.value);
document.getElementById('appearance-reset').onclick = () => {
  store.set('skin', 'macos');
  store.set('motion', 'full');
  change('theme', 'light');
};

const preferenceKeys = new Set([...fields].map(field => 'jsadmin.' + field.name));
window.addEventListener('storage', event => {
  if (event.key && !preferenceKeys.has(event.key)) return;
  // Keep in-progress project edits intact when a different tab switches languages.
  const editor = document.querySelector('#tools[open], #config[open]');
  if (editor) editor.addEventListener('close', update, { once: true });
  else update();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
update();
await loadSharedPrefs();
update();
