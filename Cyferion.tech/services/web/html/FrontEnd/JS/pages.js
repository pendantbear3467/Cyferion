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

  async function isAuthed(apiBase) {
    try {
      var res = await fetch(apiBase + '/auth/me', { credentials: 'include' });
      return res.ok;
    } catch (e) {
      return false;
    }
  }

  function setBadge(selector, ok, textOk, textFail) {
    var el = document.querySelector(selector);
    if (!el) return;
    if (ok) {
      el.textContent = textOk;
    } else {
      el.textContent = textFail;
    }
  }

  async function updateStatusBadges() {
    var apiBase = getApiBase();
    if (!apiBase) {
      setBadge('[data-env-badge]', true, 'Static', 'Static');
      setBadge('[data-api-badge]', false, 'Online', 'Offline');
      return;
    }

    setBadge('[data-env-badge]', true, 'Local', 'Local');

    try {
      var res = await fetch(apiBase + '/health', { method: 'GET' });
      setBadge('[data-api-badge]', res.ok, 'Online', 'Offline');
    } catch (e) {
      setBadge('[data-api-badge]', false, 'Online', 'Offline');
    }
  }

  async function enforceAuthForProtectedPages() {
    var path = (location && location.pathname) ? String(location.pathname) : '';
    var isProtected = path === '/dashboards.html' || path.endsWith('/dashboards.html');
    if (!isProtected) return;

    var apiBase = getApiBase();
    if (!apiBase) {
      var next0 = encodeURIComponent(path + (location.search || ''));
      location.replace('/registration/registration.html?next=' + next0);
      return;
    }

    var ok = await isAuthed(apiBase);
    if (ok) return;

    var next = encodeURIComponent(path + (location.search || ''));
    location.replace('/registration/registration.html?next=' + next);
  }

  document.addEventListener('DOMContentLoaded', function () {
    enforceAuthForProtectedPages();
    updateStatusBadges();
  });
})();
