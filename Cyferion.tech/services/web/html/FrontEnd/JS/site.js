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

  function setYear() {
    var el = document.querySelector("[data-year]");
    if (el) el.textContent = String(new Date().getFullYear());
  }

  function enableNavToggle() {
    document.documentElement.classList.add("js");

    var toggle = document.querySelector("[data-nav-toggle]");
    var nav = document.querySelector("[data-nav]");
    if (!toggle || !nav) return;

    toggle.addEventListener("click", function () {
      var open = nav.getAttribute("data-open") === "true";
      nav.setAttribute("data-open", open ? "false" : "true");
      toggle.setAttribute("aria-expanded", open ? "false" : "true");
    });

    document.addEventListener("click", function (e) {
      if (nav.getAttribute("data-open") !== "true") return;
      if (toggle.contains(e.target) || nav.contains(e.target)) return;
      nav.setAttribute("data-open", "false");
      toggle.setAttribute("aria-expanded", "false");
    });
  }

  function setAuthLinkAuthed() {
    var authLink = document.querySelector("[data-auth-link]");
    if (!authLink) return;
    authLink.textContent = "Dashboard";
    authLink.setAttribute("href", "/dashboards.html");
  }

  function setAuthLinkGuest() {
    var authLink = document.querySelector("[data-auth-link]");
    if (!authLink) return;
    authLink.textContent = "Sign in";
    authLink.setAttribute("href", "/registration/registration.html");
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function renderUserMenu(user) {
    var host = document.querySelector("[data-user-menu]");
    if (!host) return;

    var name = (user && user.name) ? String(user.name) : "Signed in";
    var email = (user && user.email) ? String(user.email) : "";
    var initials = "CU";
    if (name && name.trim()) {
      var parts = name.trim().split(/\s+/);
      initials = (parts[0] ? parts[0][0] : "C") + (parts[1] ? parts[1][0] : "U");
      initials = initials.toUpperCase();
    }

    host.innerHTML = "";

    var wrapper = document.createElement("div");
    wrapper.className = "user-menu";

    var button = document.createElement("button");
    button.type = "button";
    button.className = "user-avatar";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.textContent = initials;

    var dropdown = document.createElement("div");
    dropdown.className = "user-dropdown";
    dropdown.hidden = true;

    dropdown.innerHTML =
      '<div class="user-dropdown-header">' +
      '  <div class="user-name">' + escapeHtml(name) + '</div>' +
      '  <div class="user-email">' + escapeHtml(email) + '</div>' +
      '</div>' +
      '<div class="user-dropdown-actions">' +
      '  <button class="user-action" type="button" data-action="dashboard">Open dashboard</button>' +
      '  <button class="user-action" type="button" data-action="logout">Sign out</button>' +
      '</div>';

    wrapper.appendChild(button);
    wrapper.appendChild(dropdown);
    host.appendChild(wrapper);

    function close() {
      dropdown.hidden = true;
      button.setAttribute("aria-expanded", "false");
    }

    function open() {
      dropdown.hidden = false;
      button.setAttribute("aria-expanded", "true");
    }

    button.addEventListener("click", function () {
      if (dropdown.hidden) open();
      else close();
    });

    dropdown.addEventListener("click", function (e) {
      var t = e.target;
      if (!(t instanceof HTMLElement)) return;
      var action = t.getAttribute("data-action");
      if (action === "dashboard") {
        location.assign("/dashboards.html");
        return;
      }
      if (action === "logout") {
        var apiBase = getApiBase();
        if (!apiBase) {
          location.assign("/");
          return;
        }
        fetch(apiBase + "/auth/logout", { method: "POST", credentials: "include" })
          .catch(function () {})
          .finally(function () {
            location.assign("/");
          });
      }
    });

    document.addEventListener("click", function (e) {
      if (dropdown.hidden) return;
      if (wrapper.contains(e.target)) return;
      close();
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") close();
    });
  }

  async function ensureCsrfCookie(apiBase) {
    try {
      await fetch(apiBase + "/auth/csrf", { credentials: "include" });
    } catch (e) {
      // ignore
    }
  }

  async function hydrateAuthUi() {
    var apiBase = getApiBase();
    if (!apiBase) {
      setAuthLinkGuest();
      return;
    }

    await ensureCsrfCookie(apiBase);

    try {
      var res = await fetch(apiBase + "/auth/me", { credentials: "include" });
      if (!res.ok) throw new Error("unauthorized");
      var data = await res.json();
      if (!data || !data.user) throw new Error("no_user");
      setAuthLinkAuthed();
      renderUserMenu(data.user);
    } catch (e) {
      setAuthLinkGuest();
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    setYear();
    enableNavToggle();
    hydrateAuthUi();
  });
})();
