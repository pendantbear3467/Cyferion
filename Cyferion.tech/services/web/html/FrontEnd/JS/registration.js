(function () {
  "use strict";

  function getApiBase() {
    if (window.CYFERION_USE_API && window.CYFERION_API_BASE) return String(window.CYFERION_API_BASE);
    var host = (location && location.hostname) ? String(location.hostname) : "";
    var isLocal = host === "localhost" || host === "127.0.0.1";
    var isCyferion = host === "cyferion.tech" || host.endsWith(".cyferion.tech");

    if (isLocal) return "http://" + host + ":5050";
    if (isCyferion) return "https://api.cyferion.tech";
    return "";
  }

  var csrfToken = '';

  async function initCsrf() {
    var apiBase = getApiBase();
    if (!apiBase) return;
    try {
      var res = await fetch(apiBase + '/auth/csrf', { credentials: 'include' });
      var data = await res.json();
      csrfToken = (data && data.csrfToken) ? String(data.csrfToken) : '';
    } catch (e) {
      csrfToken = '';
    }
  }

  function qs(name) {
    try {
      return new URLSearchParams(location.search).get(name);
    } catch (e) {
      return null;
    }
  }

  function setActiveTab(tab) {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });

    var loginForm = document.getElementById('loginForm');
    var signupForm = document.getElementById('signupForm');
    if (loginForm) loginForm.classList.toggle('hidden', tab !== 'login');
    if (signupForm) signupForm.classList.toggle('hidden', tab !== 'signup');
  }

  function wireTabs() {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-tab') || 'login';
        setActiveTab(tab);
      });
    });
  }

  function wirePasswordToggles() {
    document.querySelectorAll('.password-toggle').forEach(function (toggle) {
      toggle.addEventListener('click', function () {
        var group = toggle.closest('.input-group');
        if (!group) return;
        var input = group.querySelector('input[type="password"], input[type="text"]');
        if (!input) return;
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    });
  }

  function humanError(code) {
    switch (code) {
      case 'invalid_credentials': return 'Invalid email or password.';
      case 'account_locked': return 'Too many attempts. Try again in a bit.';
      case 'missing_credentials': return 'Enter your email and password.';
      case 'email_in_use': return 'That email is already in use.';
      case 'invalid_email': return 'Please enter a valid email.';
      case 'weak_password': return 'Password must be at least 12 characters.';
      case 'csrf_failed': return 'Security check failed. Refresh the page and try again.';
      default: return 'Something went wrong. Please try again.';
    }
  }

  function showAlert(msg) {
    // Keep it simple: no new UI components.
    alert(String(msg));
  }

  function updateLegalLinks() {
    document.querySelectorAll('a').forEach(function (a) {
      var text = (a.textContent || '').toLowerCase();
      if (text.includes('terms of service')) a.setAttribute('href', '/information/termsOfservice.html');
      if (text.includes('privacy policy')) a.setAttribute('href', '/information/PrivacyPolicy.html');
    });
  }

  function wireSocialButtons() {
    document.querySelectorAll('.social-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        showAlert('Social sign-in is not wired yet in this local demo.');
      });
    });
  }

  function wireLogin() {
    var form = document.getElementById('loginForm');
    if (!form) return;

    form.addEventListener('submit', async function (e) {
      e.preventDefault();

      var apiBase = getApiBase();
      if (!apiBase) return showAlert('API is not configured. Start docker compose (api) first.');

      var email = (document.getElementById('loginEmail') || {}).value || '';
      var password = (document.getElementById('loginPassword') || {}).value || '';

      try {
        if (!csrfToken) await initCsrf();
        var data = await fetch(apiBase + '/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({ email: email, password: password }),
        });
        var json = null;
        try { json = await data.json(); } catch (e0) { /* ignore */ }
        if (!data.ok) throw new Error((json && json.error) ? String(json.error) : 'login_failed');

        var next = qs('next');
        location.assign(next ? decodeURIComponent(next) : '/dashboards.html');
      } catch (err) {
        showAlert(humanError(err.message));
      }
    });
  }

  function wireSignup() {
    var form = document.getElementById('signupForm');
    if (!form) return;

    form.addEventListener('submit', async function (e) {
      e.preventDefault();

      var apiBase = getApiBase();
      if (!apiBase) return showAlert('API is not configured. Start docker compose (api) first.');

      var name = (document.getElementById('signupName') || {}).value || '';
      var email = (document.getElementById('signupEmail') || {}).value || '';
      var password = (document.getElementById('signupPassword') || {}).value || '';
      var confirm = (document.getElementById('confirmPassword') || {}).value || '';

      if (password !== confirm) return showAlert('Passwords do not match.');

      try {
        if (!csrfToken) await initCsrf();
        var data = await fetch(apiBase + '/auth/signup', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({ name: name, email: email, password: password }),
        });
        var json = null;
        try { json = await data.json(); } catch (e0) { /* ignore */ }
        if (!data.ok) throw new Error((json && json.error) ? String(json.error) : 'signup_failed');

        var next = qs('next');
        location.assign(next ? decodeURIComponent(next) : '/dashboards.html');
      } catch (err) {
        showAlert(humanError(err.message));
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initCsrf();
    wireTabs();
    wirePasswordToggles();
    wireSocialButtons();
    wireLogin();
    wireSignup();
    updateLegalLinks();
  });
})();
