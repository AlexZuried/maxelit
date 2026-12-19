/* Tilexam - auth-page.js
   Login and register forms with inline validation, password visibility
   toggle and redirect back to the page that required login. */
'use strict';

(function () {
  const { $, getParams } = MX;

  function nextUrl() {
    const n = getParams().get('next');
    return n && /^[a-z]+\.html(\?.*)?$/i.test(n) ? n : 'dashboard.html';
  }

  function wirePasswordToggle(root) {
    root.querySelectorAll('.input-eye').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = btn.parentElement.querySelector('input');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.innerHTML = MX.UI.icon(show ? 'eyeOff' : 'eye', 18);
        btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
    });
  }

  function setError(msg) { const el = $('#auth-error'); el.textContent = msg || ''; }

  function initLogin() {
    const form = $('#login-form');
    wirePasswordToggle(form);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      setError('');
      const btn = $('#login-submit');
      btn.disabled = true; btn.textContent = 'Logging in…';
      try {
        await MX.Auth.login($('#login-email').value, $('#login-password').value);
        MX.UI.toast('Welcome back!', 'success');
        window.location.href = nextUrl();
      } catch (err) {
        setError(err.message);
        btn.disabled = false; btn.textContent = 'Log in';
      }
    });
  }

  function initRegister() {
    const form = $('#register-form');
    wirePasswordToggle(form);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      setError('');
      const pwd = $('#reg-password').value, pwd2 = $('#reg-password2').value;
      if (pwd !== pwd2) { setError('Passwords do not match.'); return; }
      const btn = $('#reg-submit');
      btn.disabled = true; btn.textContent = 'Creating account…';
      try {
        await MX.Auth.register({
          name: $('#reg-name').value,
          email: $('#reg-email').value,
          password: pwd
        });
        MX.UI.toast('Account created. Welcome to Tilexam!', 'success');
        window.location.href = nextUrl();
      } catch (err) {
        setError(err.message);
        btn.disabled = false; btn.textContent = 'Create free account';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (document.body.dataset.page === 'login') initLogin();
    if (document.body.dataset.page === 'register') initRegister();
  });
})();
