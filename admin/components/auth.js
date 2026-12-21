import { S } from '../core/state.js';
import { t } from '../core/i18n.js';
import { $, el, svg, icon, dialog, toast } from '../core/dom.js';
import { authLogin, authChangePassword } from '../core/api.js';

export function setAuthBusy(button, busy, label) {
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
  button.lastChild.textContent = ' ' + t(label);
}

let motionTimer;
export function clearAuthChange() {
  clearTimeout(motionTimer);
  window.removeEventListener('keydown', clearAuthChange, true);
  $('.auth-result')?.remove();
  delete $('.app').dataset.authMotion;
}

function authEmblem(entering) {
  const mark = svg('svg', {
    viewBox: '0 0 64 64', width: 64, height: 64, fill: 'none',
    stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  }, entering
    ? svg('path', { class: 'auth-check', 'stroke-width': 7, pathLength: 1, d: 'M12 33l13 13 27-29' })
    : svg('g', {},
        svg('path', { class: 'auth-shackle', 'stroke-width': 5, d: 'M20 38V23a12 12 0 0 1 24 0v6' }),
        svg('path', { fill: 'currentColor', stroke: 'none', 'fill-rule': 'evenodd',
          d: 'M18 26h28q6 0 6 6v19q0 6-6 6H18q-6 0-6-6V32q0-6 6-6 M30 42a4 4 0 1 1 4 0v5a2 2 0 0 1-4 0Z' })));
  const ring = svg('svg', { class: 'auth-ring', viewBox: '0 0 140 140', fill: 'none' },
    svg('circle', { cx: 70, cy: 70, r: 64, stroke: 'currentColor', opacity: .2 }),
    svg('circle', { cx: 70, cy: 70, r: 64, stroke: 'currentColor', 'stroke-width': 2.5,
      'stroke-linecap': 'round', pathLength: 1, class: 'auth-trace' }));
  return el('div', { class: 'auth-emblem', 'aria-hidden': 'true' }, ring,
    el('span', { class: 'auth-orbit' }),
    el('span', { class: 'auth-symbol' }, mark),
    [1, 2, 3, 4].map(() => el('i', { class: 'auth-spark' })));
}

// Render over the destination only, without taking a snapshot of the outgoing screen.
export function showAuthChange(direction) {
  clearAuthChange();
  const entering = direction === 'in';
  const animate = document.documentElement.dataset.motion === 'full' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (animate) $('.app').dataset.authMotion = direction;
  const result = el('div', { class: 'auth-result auth-' + direction, role: 'status', 'aria-atomic': 'true' },
    el('div', { class: 'auth-card' }, authEmblem(entering),
      el('strong', {}, t(entering ? 'logged_in' : 'logged_out')),
      el('span', { class: 'auth-brand' }, 'JSAMPP DB Studio')));
  document.body.append(result);
  result.addEventListener('click', clearAuthChange);
  window.addEventListener('keydown', clearAuthChange, true);
  // Let the last frame finish even if constructing the dashboard took a few frames.
  result.addEventListener('animationend', event => {
    if (event.target === result && event.animationName === 'auth-veil') clearAuthChange();
  });
  motionTimer = setTimeout(clearAuthChange, animate ? 2700 : 1500);
}

export function renderLoginView(onSuccess) {
  const main = $('#main');
  const errBox = el('div', { class: 'error', hidden: true });
  const userInp = el('input', {
    type: 'text',
    value: S.auth.username || '',
    autocomplete: 'username',
    required: true,
  });
  const passInp = el('input', {
    type: 'password',
    placeholder: '••••••••',
    autocomplete: 'current-password',
    required: true,
  });
  const submitBtn = el('button', { type: 'submit', class: 'primary login-btn' },
    icon('lock', 14), ' ', t('login_btn'));

  const form = el('form', {
    class: 'login-form',
    onsubmit: async (e) => {
      e.preventDefault();
      if (submitBtn.disabled) return;
      errBox.hidden = true;
      setAuthBusy(submitBtn, true, 'signing_in');
      try {
        const r = await authLogin(userInp.value, passInp.value);
        passInp.value = '';
        S.auth = { checked: true, authenticated: true, username: r.username || 'root', isDefault: Boolean(r.isDefault) };
        if (S.auth.isDefault) {
          // ยังเป็นรหัสเริ่มต้น "root": บังคับตั้งรหัสใหม่ก่อนเข้าใช้งาน (เซิร์ฟเวอร์ก็ไม่ยอมให้ทำอย่างอื่นจนกว่าจะเปลี่ยน)
          const dlg = openChangePasswordModal(() => onSuccess?.());
          dlg.addEventListener('close', () => { if (S.auth.isDefault) { S.auth.authenticated = false; onSuccess?.(); } });
        } else await onSuccess?.();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
        passInp.select();
        passInp.focus();
      } finally {
        setAuthBusy(submitBtn, false, 'login_btn');
      }
    },
  },
    el('div', { class: 'field' }, el('label', {}, t('login_user')), userInp),
    el('div', { class: 'field' }, el('label', {}, t('login_pass')), passInp),
    errBox,
    submitBtn
  );

  const card = el('div', { class: 'login-card' },
    el('div', { class: 'login-head' },
      el('div', { class: 'brand-logo' }, 'JS'),
      el('div', {},
        el('h1', {}, t('login_title')),
        el('p', { class: 'muted' }, t('login_sub')))),
    form,
    S.auth.isDefault ? el('p', { class: 'login-hint' }, t('login_default_hint')) : null
  );

  main.replaceChildren(el('div', { class: 'login-wrap' }, card));
  setTimeout(() => (userInp.value ? passInp : userInp).focus(), 20);
}

export function openChangePasswordModal(onChanged) {
  const errBox = el('div', { class: 'error', hidden: true });
  const userInp = el('input', { type: 'text', autocomplete: 'username', value: S.auth.username,
    maxlength: 64, required: true, 'aria-label': t('login_user') });
  const curInp = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  const newInp = el('input', { type: 'password', autocomplete: 'new-password', required: S.auth.isDefault });
  const cfmInp = el('input', { type: 'password', autocomplete: 'new-password', required: S.auth.isDefault });

  let dlg;
  const saveBtn = el('button', { type: 'button', class: 'primary' }, t('save'));

  const submitChange = async () => {
    if (saveBtn.disabled) return;
    errBox.hidden = true;
    const username = userInp.value.trim();
    if (!username) {
      errBox.textContent = t('username_required');
      errBox.hidden = false;
      userInp.focus();
      return;
    }
    if (!newInp.value && (S.auth.isDefault || username === S.auth.username)) {
      errBox.textContent = t('new_pass');
      errBox.hidden = false;
      newInp.focus();
      return;
    }
    if (newInp.value !== cfmInp.value) {
      errBox.textContent = t('pass_mismatch');
      errBox.hidden = false;
      cfmInp.focus();
      return;
    }
    saveBtn.disabled = true;
    try {
      const result = await authChangePassword(curInp.value, newInp.value, username);
      S.auth.username = result.username;
      S.auth.isDefault = false;
      dlg.close();
      toast(t('pass_saved'));
      onChanged?.();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    } finally {
      saveBtn.disabled = false;
    }
  };

  saveBtn.addEventListener('click', submitChange);
  [userInp, curInp, newInp, cfmInp].forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitChange();
      }
    });
  });

  const content = el('div', { class: 'form' },
    el('p', { class: 'muted' }, t(S.auth.isDefault ? 'account_required' : 'account_hint')),
    el('div', { class: 'field' }, el('label', {}, t('login_user')), userInp),
    el('div', { class: 'field' }, el('label', {}, t('cur_pass')), curInp),
    el('div', { class: 'field' }, el('label', {}, t('new_pass')), newInp),
    el('div', { class: 'field' }, el('label', {}, t('confirm_pass')), cfmInp),
    errBox
  );

  dlg = dialog(t('account_title'), content, [saveBtn]);
  setTimeout(() => curInp.focus(), 20);
  return dlg;
}
