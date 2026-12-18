import { S } from '../core/state.js';
import { t } from '../core/i18n.js';
import { $, el, icon, dialog, toast } from '../core/dom.js';
import { authLogin, authChangePassword } from '../core/api.js';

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
      submitBtn.disabled = true;
      try {
        const r = await authLogin(userInp.value, passInp.value);
        S.auth = { checked: true, authenticated: true, username: r.username || 'root', isDefault: Boolean(r.isDefault) };
        if (S.auth.isDefault) {
          // ยังเป็นรหัสเริ่มต้น "root": บังคับตั้งรหัสใหม่ก่อนเข้าใช้งาน (เซิร์ฟเวอร์ก็ไม่ยอมให้ทำอย่างอื่นจนกว่าจะเปลี่ยน)
          const dlg = openChangePasswordModal(() => onSuccess?.());
          dlg.addEventListener('close', () => { if (S.auth.isDefault) { S.auth.authenticated = false; onSuccess?.(); } });
        } else onSuccess?.();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
        passInp.select();
        passInp.focus();
      } finally {
        submitBtn.disabled = false;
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