'use strict';
/**
 * ProTrack Enterprise — Main App Controller
 * Role switching, page routing, boot sequence.
 * To add a new page: add a nav entry in NAVS, add a section in index.html,
 * add a render call in the PAGE_RENDER_MAP.
 */

const NAVS = {
  operator:   [['op-entry',   '🏭 Production Entry'], ['op-view',    '📋 Shift View']],
  ppc:        [['ppc-plan',   '📅 Plan Upload'],       ['ppc-view',   '🔍 Plan View']],
  supervisor: [['sup-plant',  '🏭 Plant Head'],        ['sup-dash',   '📊 Dashboard'],['sup-reports','📈 Reports'],   ['sup-prod', '📄 PMR']],
  admin:      [['adm-master', '⚙ Master Data'],       ['adm-slots',  '🕐 Shift Slots'],['adm-dt','🔴 DT Categories'],['adm-defcat','🔴 Defect Cats'],['adm-audit','🗂 Audit/DB'],['adm-import','⬆ Import JSON'],['adm-users','👤 Users']],
};

// What to call when a page becomes active
const PAGE_RENDER_MAP = {
  'op-entry':    () => Op.render(),
  'op-view':     () => Op.view(),
  'ppc-plan':    () => { Plan.render(); },
  'ppc-view':    () => Plan.view(),
  'sup-dash':    () => Dash.render(),
  'sup-plant':   () => PlantHead.render(),
  'sup-reports': () => Reports.show('plan'),
  'sup-prod':    () => PMR.render(),
  'adm-master':  () => Admin.render(),
  'adm-slots':   () => Slots.render(),
  'adm-dt':      () => DTCat.render(),
  'adm-audit':   () => { DBX.health(); DBX.audit(); },
  'adm-import':  () => ImportJSON.init(),
  'adm-defcat':   () => DefectCat.render(),
  'adm-users':    () => Users.render(),
};

const App = {
  _currentRole: 'operator',
  _currentPage: 'op-entry',

  async boot() {
    // Set all date inputs to today
    const d = today();
    ['op-date','ov-date','pl-date','pv-from','pv-to','dash-date','pmr-date','r-from','r-to'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = d;
    });

    // Bind role buttons
    document.querySelectorAll('.role-btn').forEach(btn => {
      btn.addEventListener('click', () => this.selectRole(btn.dataset.role));
    });
    document.getElementById('switch-role-btn')?.addEventListener('click', () => {
      document.getElementById('role-tabs')?.classList.remove('locked');
      Toast.info('Select a role.');
    });

    // Dashboard view toggle
    document.getElementById('dash-view-cards')?.addEventListener('click', () => {
      document.querySelectorAll('.view-toggle__btn').forEach(b => b.classList.remove('active'));
      document.getElementById('dash-view-cards')?.classList.add('active');
      Dash.setView('cards');
    });
    document.getElementById('dash-view-table')?.addEventListener('click', () => {
      document.querySelectorAll('.view-toggle__btn').forEach(b => b.classList.remove('active'));
      document.getElementById('dash-view-table')?.classList.add('active');
      Dash.setView('table');
    });

    // Operator load button
    document.getElementById('op-load-btn')?.addEventListener('click', () => Op.render());

    // Shift view load button
    document.getElementById('ov-load-btn')?.addEventListener('click', () => Op.view());

    // Plan buttons
    document.getElementById('plan-template-btn')?.addEventListener('click', () => Plan.template());
    document.getElementById('plan-csv-input')?.addEventListener('change', e => Plan.loadCSV(e));
    document.getElementById('pl-save-btn')?.addEventListener('click', () => Plan.add());
    document.getElementById('pv-load-btn')?.addEventListener('click', () => Plan.view());
    document.getElementById('plan-export-btn')?.addEventListener('click', () => Plan.exportPlan());

    // Dashboard refresh
    document.getElementById('dash-refresh-btn')?.addEventListener('click', () => Dash.render());
    document.getElementById('dash-date')?.addEventListener('change', () => Dash.render());
    document.getElementById('dash-shift')?.addEventListener('change', () => Dash.render());

    // Reports type buttons
    document.querySelectorAll('.rep-type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.rep-type-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        Reports.show(btn.dataset.type);
      });
    });
    document.getElementById('rep-export-btn')?.addEventListener('click', () => Reports.exportCurrent());

    // PMR
    document.getElementById('pmr-load-btn')?.addEventListener('click', () => PMR.render());
    document.getElementById('pmr-export-btn')?.addEventListener('click', () => PMR.exportExcel());
    document.getElementById('pmr-fractal')?.addEventListener('change', () => PMR.fractalChange());

    // Admin audit
    document.getElementById('audit-load-more-btn')?.addEventListener('click', () => DBX.loadMore());

    // Refresh + export buttons in top bar
    document.getElementById('refresh-btn')?.addEventListener('click', async () => {
      await AppState.loadMasters();
      this.page(this._currentPage);
      Toast.ok('Data refreshed.');
    });
    document.getElementById('export-json-btn')?.addEventListener('click', async () => {
      if (!(await AdminAuth.ensure())) return;
      try {
        const data = await API.MasterAPI.exportMaster();
        dl('protrack_master_export_' + today() + '.json', JSON.stringify(data, null, 2), 'application/json');
        Toast.ok('Master data exported.');
      } catch(e) { Toast.err(e.message); }
    });

    // Mobile sidebar toggle
    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
      document.getElementById('sidebar')?.classList.toggle('open');
    });

    // URL params — allow deep linking (e.g. ?date=2026-06-08&line=l2010&shift=A)
    const params = new URLSearchParams(window.location.search);
    if (params.get('date')) {
      ['op-date','dash-date','pmr-date','r-from','r-to'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = params.get('date');
      });
    }
    if (params.get('line')) {
      const el = document.getElementById('op-line'); if (el) el.value = params.get('line');
    }
    if (params.get('shift')) {
      const el = document.getElementById('op-shift'); if (el) el.value = params.get('shift');
    }

    // Boot: load master data, then paint the default role
    try {
      await AppState.loadMasters();
      document.getElementById('db-status-pill').textContent = '● Connected';
      document.getElementById('db-status-pill').style.background = '#059669';
      document.getElementById('db-status-pill').style.color = '#fff';
    } catch(e) {
      document.getElementById('db-status-pill').textContent = '✕ DB Error';
      document.getElementById('db-status-pill').style.background = '#dc2626';
      document.getElementById('db-status-pill').style.color = '#fff';
      Toast.err('Could not connect to server: ' + e.message);
    }

    // Show only the role tabs this account may open, then land on
    // the first allowed tab (an operator account goes straight to entry,
    // a PPC account to planning, etc.).
    AuthSession.applyRoleTabs();
    this.selectRole(AuthSession.uiTabs()[0] || 'operator');
  },

  async selectRole(role) {
    // Server-enforced RBAC replaces the old client-side password gate.
    if (!AuthSession.uiTabs().includes(role)) {
      Toast.err('Your account does not have access to this role.');
      return;
    }

    this._currentRole = role;

    // Update role buttons
    document.querySelectorAll('.role-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.role === role);
    });
    document.getElementById('role-tabs')?.classList.add('locked');

    // Build nav
    const navEl = document.getElementById('main-nav');
    if (navEl) {
      navEl.innerHTML = (NAVS[role] || []).map(([id, label], i) =>
        `<button class="nav-btn${i===0?' active':''}" data-page="${id}" data-onclick="App.page('${id}',this)">
           <span class="nav-btn__icon"></span>${esc(label)}
         </button>`
      ).join('');
    }

    // Go to first page of role
    const first = NAVS[role]?.[0]?.[0];
    if (first) this.page(first);
  },

  page(id, btn) {
    this._currentPage = id;

    // Show correct section
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const pg = document.getElementById(id);
    if (pg) pg.classList.add('active');

    // Highlight nav button
    if (btn) {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    } else {
      document.querySelectorAll('.nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.page === id);
      });
    }

    // Scroll to top on mobile
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Close mobile sidebar
    document.getElementById('sidebar')?.classList.remove('open');

    // Trigger renderer
    if (PAGE_RENDER_MAP[id]) PAGE_RENDER_MAP[id]();
  },
};

window.App = App;

// ─── Unsaved change guard ─────────────────────────────
window.addEventListener('beforeunload', (e) => {
  // If any draft-bar is visible, warn on navigate away
  const hasDraft = !!document.querySelector('.draft-bar');
  if (hasDraft) { e.preventDefault(); e.returnValue = ''; }
});

// ─── Boot ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Restore the session from the httpOnly refresh cookie; otherwise
  // show the login screen and boot only after a successful sign-in.
  const ok = await AuthSession.init();
  if (ok) { App.boot(); License.check(); }
  else AuthSession.showLogin(() => { App.boot(); License.check(); });
});
