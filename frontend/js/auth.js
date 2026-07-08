'use strict';
/**
 * ProTrack Enterprise — Auth Session (loads BEFORE api.js)
 * ─────────────────────────────────────────────────────────
 * Access token lives ONLY in memory (never localStorage — XSS-safe).
 * Refresh token lives in an httpOnly SameSite=Strict cookie set by the
 * server; JS cannot read it. On page load AuthSession.init() silently
 * refreshes to restore the session. apiFetch (api.js) attaches the
 * Bearer token and retries once through tryRefresh() on a 401.
 *
 * Server-side authorize() middleware is the real enforcement — hiding
 * UI here is user experience, not security.
 */
const AuthSession = (() => {
  let _token = null;
  let _user = null;
  let _permissions = [];
  let _uiTabs = [];
  let _refreshing = null;   // in-flight refresh promise (dedupes concurrent 401s)
  let _onLogin = null;      // continuation after successful login

  const token = () => _token;
  const user = () => _user;
  const can = (perm) => _permissions.includes(perm);
  const uiTabs = () => _uiTabs;
  const isAuthenticated = () => !!_token;

  function _set(data) {
    _token = data.accessToken || _token;
    _user = data.user;
    _permissions = data.permissions || [];
    _uiTabs = data.uiTabs || [];
    _renderUserChip();
  }
  function _clear() {
    _token = null; _user = null; _permissions = []; _uiTabs = [];
    _renderUserChip();
  }

  // ─── Session lifecycle ─────────────────────────────
  async function init() {
    return tryRefresh();
  }

  async function tryRefresh() {
    if (_refreshing) return _refreshing;
    _refreshing = (async () => {
      try {
        const r = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
        if (!r.ok) { _clear(); return false; }
        _set(await r.json());
        return true;
      } catch { _clear(); return false; }
    })().finally(() => { _refreshing = null; });
    return _refreshing;
  }

  async function login(username, password) {
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Login failed');
    _set(data);
    return _user;
  }

  async function logout() {
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch {}
    _clear();
    // Full reload: wipes every rendered page and all in-memory state so
    // the next person to sign in starts from a blank slate and sees only
    // what THEIR role allows. Never leave the previous user's screen
    // behind the login box.
    window.location.replace(window.location.pathname);
  }

  // ─── Login overlay ─────────────────────────────────
  function showLogin(onSuccess) {
    if (onSuccess) _onLogin = onSuccess;
    if (document.getElementById('pt-login-overlay')) return;

    const div = document.createElement('div');
    div.id = 'pt-login-overlay';
    div.innerHTML = `
      <div style="position:fixed;inset:0;background:#0f172a;display:flex;align-items:center;justify-content:center;z-index:99999">
        <div style="background:#fff;border-radius:14px;padding:32px;width:min(380px,90vw);box-shadow:0 20px 60px rgba(0,0,0,.4)">
          <h2 style="margin:0 0 4px;font-size:20px;font-weight:900;color:#0f172a">ProTrack Enterprise</h2>
          <p style="margin:0 0 20px;font-size:13px;color:#64748b">Sign in to continue</p>
          <div id="pt-login-err" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:8px 12px;font-size:12px;margin-bottom:12px"></div>
          <label style="display:block;font-size:12px;font-weight:700;color:#334155;margin-bottom:4px">Username</label>
          <input id="pt-login-user" autocomplete="username" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:14px;margin-bottom:12px">
          <label style="display:block;font-size:12px;font-weight:700;color:#334155;margin-bottom:4px">Password</label>
          <input id="pt-login-pass" type="password" autocomplete="current-password" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:14px;margin-bottom:20px">
          <button id="pt-login-btn" style="width:100%;background:var(--blue);color:#fff;border:0;border-radius:8px;padding:11px;font-size:14px;font-weight:800;cursor:pointer">Sign in</button>
        </div>
      </div>`;
    document.body.appendChild(div);

    const err = div.querySelector('#pt-login-err');
    const btn = div.querySelector('#pt-login-btn');
    const u = div.querySelector('#pt-login-user');
    const p = div.querySelector('#pt-login-pass');

    async function submit() {
      err.style.display = 'none';
      btn.disabled = true; btn.textContent = 'Signing in…';
      try {
        await login(u.value.trim(), p.value);
        hideLogin();
        const fn = _onLogin; _onLogin = null;
        if (fn) fn();
      } catch (e) {
        err.textContent = e.message;
        err.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Sign in';
        p.value = ''; p.focus();
      }
    }
    btn.addEventListener('click', submit);
    p.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    u.addEventListener('keydown', e => { if (e.key === 'Enter') p.focus(); });
    u.focus();
  }

  function hideLogin() {
    document.getElementById('pt-login-overlay')?.remove();
  }

  // ─── User chip + logout in the top bar ─────────────
  function _renderUserChip() {
    let chip = document.getElementById('pt-user-chip');
    if (!_user) { chip?.remove(); return; }
    if (!chip) {
      const anchor = document.getElementById('plant-pill')?.parentElement || document.body;
      chip = document.createElement('span');
      chip.id = 'pt-user-chip';
      chip.style.cssText = 'display:inline-flex;align-items:center;gap:8px;margin-left:10px;font-size:12px;font-weight:700;color:#334155';
      anchor.appendChild(chip);
    }
    chip.innerHTML = `👤 ${_user.fullName || _user.username} <span style="background:#e2e8f0;border-radius:6px;padding:2px 7px;font-size:10px;text-transform:uppercase">${_user.role}</span>
      <button id="pt-logout-btn" style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;padding:3px 9px;font-size:11px;cursor:pointer">Sign out</button>`;
    chip.querySelector('#pt-logout-btn').addEventListener('click', () => logout());
  }

  /** Hide role tabs the signed-in account may not open (UX only). */
  function applyRoleTabs() {
    document.querySelectorAll('.role-btn').forEach(btn => {
      btn.style.display = _uiTabs.includes(btn.dataset.role) ? '' : 'none';
    });
  }

  return { init, tryRefresh, login, logout, token, user, can, uiTabs, isAuthenticated, showLogin, hideLogin, applyRoleTabs };
})();
