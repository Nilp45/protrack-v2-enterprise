'use strict';
/**
 * ProTrack Enterprise — User Accounts (admin only)
 * Create accounts, assign roles, reset passwords, deactivate.
 * Server enforces users:manage on every call.
 */
const Users = (() => {
  let _roles = [];

  async function render() {
    const out = document.getElementById('users-output');
    if (!out) return;
    out.innerHTML = '<div class="alert">Loading…</div>';
    try {
      const d = await API.UsersAPI.list();
      _roles = d.roles || [];
      out.innerHTML = `
        <div class="card" style="margin-bottom:16px">
          <h3 style="font-size:14px;font-weight:800;margin:0 0 12px">Create account</h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">
            <input id="u-username" class="field__input" placeholder="Username (a-z 0-9 . _ -)">
            <input id="u-fullname" class="field__input" placeholder="Full name">
            <input id="u-email"    class="field__input" placeholder="Email (optional)">
            <select id="u-role" class="field__input">${_roles.map(r => `<option value="${r}">${r}</option>`).join('')}</select>
            <input id="u-password" type="password" class="field__input" placeholder="Password (min 10 chars)">
            <button class="btn btn--primary" data-onclick="Users.create()">➕ Create</button>
          </div>
        </div>
        <div class="card">
          <h3 style="font-size:14px;font-weight:800;margin:0 0 12px">Accounts (${d.users.length})</h3>
          <input class="field__input" placeholder="🔍 Filter…" style="max-width:230px;margin-bottom:8px" data-oninput="TableFilter.apply(this)">
          <table class="table"><thead><tr>
            <th>Username</th><th>Full name</th><th>Role</th><th>Status</th><th>Last login</th><th>Actions</th>
          </tr></thead><tbody>
          ${d.users.map(u => `
            <tr>
              <td><b>${esc(u.username)}</b></td>
              <td>${esc(u.fullName || '')}</td>
              <td>
                <select class="field__input" style="padding:4px 8px" data-onchange="Users.setRole(${u.id}, this.value)">
                  ${_roles.map(r => `<option value="${r}"${r === u.role ? ' selected' : ''}>${r}</option>`).join('')}
                </select>
              </td>
              <td>${u.isActive
                ? '<span style="color:#059669;font-weight:700">● Active</span>'
                : '<span style="color:#dc2626;font-weight:700">● Disabled</span>'}</td>
              <td style="font-size:12px;color:#64748b">${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—'}</td>
              <td style="white-space:nowrap">
                <button class="btn" style="padding:4px 10px" data-onclick="Users.resetPw(${u.id}, '${esc(u.username)}')">🔑 Reset PW</button>
                <button class="btn" style="padding:4px 10px" data-onclick="Users.toggle(${u.id}, ${u.isActive})">${u.isActive ? '🚫 Disable' : '✅ Enable'}</button>
              </td>
            </tr>`).join('')}
          </tbody></table>
          <p style="font-size:11px;color:#64748b;margin:10px 0 0">
            Role changes, password resets and disabling immediately end that user's existing sessions.
            The last active admin cannot be demoted or disabled.
          </p>
        </div>`;
    } catch (e) {
      out.innerHTML = `<div class="alert alert--err">${esc(e.message)}</div>`;
    }
  }

  async function create() {
    try {
      await API.UsersAPI.create({
        username: document.getElementById('u-username').value.trim(),
        fullName: document.getElementById('u-fullname').value.trim(),
        email:    document.getElementById('u-email').value.trim(),
        role:     document.getElementById('u-role').value,
        password: document.getElementById('u-password').value,
      });
      Toast.ok('Account created.');
      render();
    } catch (e) { Toast.err(e.message); }
  }

  async function setRole(id, role) {
    try { await API.UsersAPI.update(id, { role }); Toast.ok('Role updated.'); render(); }
    catch (e) { Toast.err(e.message); render(); }
  }

  async function toggle(id, isActive) {
    try { await API.UsersAPI.update(id, { isActive: !isActive }); Toast.ok(isActive ? 'Account disabled.' : 'Account enabled.'); render(); }
    catch (e) { Toast.err(e.message); }
  }

  async function resetPw(id, username) {
    const pw = prompt(`New password for "${username}" (min 10 chars):`);
    if (!pw) return;
    try { await API.UsersAPI.update(id, { password: pw }); Toast.ok('Password reset. Their sessions were ended.'); }
    catch (e) { Toast.err(e.message); }
  }

  return { render, create, setRole, toggle, resetPw };
})();
window.Users = Users;
