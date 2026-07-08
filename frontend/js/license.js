'use strict';
/**
 * ProTrack — License UI
 * Shows a renewal banner when the license is expiring or in grace, and a
 * full-screen activation panel when locked. Admins paste the key received
 * from the vendor; everyone else sees who to contact.
 */
const License = (() => {
  let _status = null;

  async function check() {
    try {
      const r = await fetch('/api/license', {
        headers: { Authorization: `Bearer ${AuthSession.token()}` },
      });
      if (!r.ok) return;
      _status = await r.json();
      _render();
    } catch { /* network hiccup — try again next load */ }
  }

  function _render() {
    document.getElementById('pt-license-banner')?.remove();
    if (!_status || _status.devMode) return;

    if (_status.state === 'LOCKED') { showLocked(); return; }
    if (_status.state === 'ACTIVE') return;

    const isAdmin = AuthSession.user()?.role === 'admin';
    const div = document.createElement('div');
    div.id = 'pt-license-banner';
    const grace = _status.state === 'GRACE';
    div.style.cssText = `position:sticky;top:0;z-index:5000;padding:9px 16px;font-size:12.5px;font-weight:700;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;` +
      (grace ? 'background:#7f1d1d;color:#fecaca' : 'background:#78350f;color:#fde68a');
    div.innerHTML = grace
      ? `⚠ ProTrack license expired on <b>${_status.validTill}</b>. Working in grace period — <b>${_status.graceDaysLeft} day(s)</b> remaining before the system locks. ${isAdmin ? 'Enter the renewed key in the panel below the banner (click here).' : 'Please inform your administrator.'}`
      : `⏳ ProTrack license renews on <b>${_status.validTill}</b> (${_status.daysLeft} day(s) left). ${isAdmin ? 'Arrange renewal to avoid interruption. Click here to enter a new key.' : ''}`;
    if (isAdmin) { div.style.cursor = 'pointer'; div.addEventListener('click', showLocked); }
    document.body.prepend(div);
  }

  /** Full-screen activation panel (also reachable from the banner). */
  function showLocked() {
    if (document.getElementById('pt-license-overlay')) return;
    const isAdmin = AuthSession.user()?.role === 'admin';
    const locked = _status?.state === 'LOCKED';
    const div = document.createElement('div');
    div.id = 'pt-license-overlay';
    div.innerHTML = `
      <div style="position:fixed;inset:0;background:#0f172aee;display:flex;align-items:center;justify-content:center;z-index:99998;padding:16px">
        <div style="background:#fff;border-radius:14px;padding:28px;width:min(520px,94vw);box-shadow:0 20px 60px rgba(0,0,0,.5)">
          <h2 style="margin:0 0 4px;font-size:18px;font-weight:900;color:#0f172a">${locked ? '🔒 License required' : '🔑 Renew license'}</h2>
          <p style="margin:0 0 14px;font-size:12.5px;color:#64748b;line-height:1.5">
            ${locked
              ? (_status?.reason === 'NO_LICENSE'
                  ? 'This installation has no license installed yet.'
                  : `The license expired on <b>${_status?.validTill || ''}</b> and the grace period has ended. Daily use is paused — <b>no data has been deleted</b>.`)
              : `Current license is valid till <b>${_status?.validTill || ''}</b>.`}
            ${isAdmin ? ' Paste the license key received from your vendor and click Activate.' : ' Please contact your administrator or vendor to renew.'}
          </p>
          ${isAdmin ? `
            <textarea id="pt-lic-key" rows="4" placeholder="Paste license key here…"
              style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:12px;font-family:monospace;margin-bottom:8px"></textarea>
            <div id="pt-lic-err" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:8px 12px;font-size:12px;margin-bottom:10px"></div>
            <div style="display:flex;gap:8px;justify-content:flex-end">
              ${locked ? '' : '<button id="pt-lic-close" style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:9px 16px;font-size:13px;font-weight:700;cursor:pointer">Close</button>'}
              <button id="pt-lic-go" style="background:var(--blue,#0e7490);color:#fff;border:0;border-radius:8px;padding:9px 20px;font-size:13px;font-weight:800;cursor:pointer">Activate</button>
            </div>` : (locked ? '' : '')}
        </div>
      </div>`;
    document.body.appendChild(div);

    div.querySelector('#pt-lic-close')?.addEventListener('click', () => div.remove());
    div.querySelector('#pt-lic-go')?.addEventListener('click', async () => {
      const err = div.querySelector('#pt-lic-err');
      const btn = div.querySelector('#pt-lic-go');
      err.style.display = 'none';
      btn.disabled = true; btn.textContent = 'Activating…';
      try {
        const r = await fetch('/api/license/activate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AuthSession.token()}` },
          body: JSON.stringify({ key: div.querySelector('#pt-lic-key').value }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Activation failed');
        div.remove();
        Toast?.ok?.(`License active till ${d.status.validTill}.`);
        window.location.reload();   // fresh start with the gate open
      } catch (e) {
        err.textContent = e.message;
        err.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Activate';
      }
    });
  }

  return { check, showLocked };
})();
