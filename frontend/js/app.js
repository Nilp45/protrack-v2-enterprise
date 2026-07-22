'use strict';
/**
 * ProTrack Enterprise — App State & Shared Utilities
 * ────────────────────────────────────────────────────
 * AppState holds all cached master data after initial load.
 * All pages read from AppState — no re-fetching masters on every render.
 */

// ─── State ───────────────────────────────────────────
const AppState = {
  ready:       false,
  role:        'operator',      // current active role
  plantName:   'ProTrack',
  fractals:    [],
  lines:       [],
  products:    [],
  dtCats:      [],
  intervals:   {},              // { A:[], B:[], C:[] }
  adminVerified: false,

  /** Reload all master data from the server */
  async loadMasters() {
    const [settings, fractals, lines, products, dtCats, intervals] = await Promise.all([
      API.MasterAPI.getSettings(),
      API.MasterAPI.getFractals(),
      API.MasterAPI.getLines(),
      API.MasterAPI.getProducts(today()),
      API.MasterAPI.getDTCats(),
      API.MasterAPI.getShiftIntervals(),
    ]);
    this.plantName = settings.plantName || 'ProTrack';
    this.sarTolerancePct = (settings.sarTolerancePct ?? 10);
    this.standardShiftMinutes = num(settings.standardShiftMinutes, 0);
    this.fractals  = fractals;
    this.lines     = lines.filter(l => l.isActive !== false);
    this.products  = products.filter(p => p.isActive !== false);
    this.dtCats    = dtCats.filter(d => d.isActive !== false);
    this.intervals = intervals;
    this.ready     = true;
    document.getElementById('plant-pill').textContent = this.plantName;
    UI.refreshDropdowns();
  },

  lineById:    (id) => AppState.lines.find(l => l.id === id),
  lineName:    (id) => AppState.lineById(id)?.name || id,
  fractalByLine: (id) => { const l = AppState.lineById(id); return AppState.fractals.find(f => f.id === l?.fractalId)?.name || ''; },
  productById: (id) => AppState.products.find(p => p.id === id),

  prodSlotsFor(shiftCode) {
    const ivs = this.intervals[shiftCode] || [];
    return ivs.filter(iv => iv.intervalType === 'PROD').sort((a, b) => a.startTime.localeCompare(b.startTime));
  },
};

// ─── Shared utilities ─────────────────────────────────

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function num(x, fb = 0) {
  const n = parseFloat(x);
  return Number.isFinite(n) ? n : fb;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

function slotMinutes(slot) {
  const parts = String(slot || '').split('-');
  if (parts.length < 2) return 0;
  const parse = t => { const [h,m] = t.split(':').map(Number); return h*60+(m||0); };
  let a = parse(parts[0]), b = parse(parts[1]);
  if (b <= a) b += 1440;
  return Math.max(0, b - a);
}

function minuteDiff(start, end) { return slotMinutes(`${start}-${end}`); }

function uid(p = 'x') { return p + Date.now().toString(36) + Math.random().toString(36).slice(2,6); }

function formatDate(d) { return d ? String(d).slice(0,10) : '—'; }

/**
 * CSV-safe cell. Excel/Sheets treat a leading = + - @ as a formula, so a
 * part number like "=cmd|..." would execute on open. Prefixing with an
 * apostrophe neutralises it; quotes are doubled per CSV rules.
 */
function csvCell(v) {
  let sVal = (v === null || v === undefined) ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(sVal)) sVal = "'" + sVal;
  return '"' + sVal.replace(/"/g, '""') + '"';
}

function dl(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

// ─── Toast notification ───────────────────────────────
const Toast = {
  _el: null,
  _timer: null,
  show(msg, type = 'info') {
    if (!this._el) this._el = document.getElementById('toast');
    if (!this._el) return;
    this._el.textContent = msg;
    this._el.className = `toast toast--${type}`;
    this._el.style.display = 'block';
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { if (this._el) this._el.style.display = 'none'; }, 3500);
  },
  ok:   (msg) => Toast.show(msg, 'ok'),
  err:  (msg) => Toast.show(msg, 'err'),
  warn: (msg) => Toast.show(msg, 'warn'),
  info: (msg) => Toast.show(msg, 'info'),
};

// ─── Table quick-filter (big-plant usability) ─────────
// Usage: <input data-oninput="TableFilter.apply(this)"> placed inside the
// same card as a .tbl-wrap table. Hides rows not matching the text;
// header (first row) and total rows stay visible.
const TableFilter = {
  apply(inputEl) {
    const q = (inputEl.value || '').toLowerCase();
    const card  = inputEl.closest('.card') || inputEl.parentElement;
    const table = card?.querySelector('.tbl-wrap table') || card?.querySelector('table');
    if (!table) return;
    const hasThead = !!table.tHead;
    table.querySelectorAll('tr').forEach((tr, i) => {
      if (tr.closest('thead')) return;                       // header rows
      if (!hasThead && i === 0) return;                      // header-as-first-row style
      if (tr.classList.contains('total-row')) return;
      tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  },
};
window.TableFilter = TableFilter;

// ─── UI helpers ───────────────────────────────────────
const UI = {
  refreshDropdowns() {
    // Fill all line selects — grouped by fractal so multi-fractal plants
    // with dozens of lines stay navigable
    document.querySelectorAll('[data-fill="lines"]').forEach(el => {
      const cur = el.value;
      const allOpt = el.dataset.allLabel ? `<option value="">${esc(el.dataset.allLabel)}</option>` : '';
      const groups = {};
      for (const l of AppState.lines) {
        const g = l.fractal?.name || (AppState.fractals.find(f => f.id === l.fractalId)?.name) || 'Other';
        (groups[g] = groups[g] || []).push(l);
      }
      const names = Object.keys(groups).sort();
      el.innerHTML = allOpt + (names.length > 1
        ? names.map(g => `<optgroup label="${esc(g)}">${groups[g].map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</optgroup>`).join('')
        : AppState.lines.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join(''));
      if (cur) el.value = cur;
    });
    // Fill all shift selects from the shift blueprint (supports any codes
    // the plant defines — A/B/C/G/N…, overlapping times allowed)
    const shiftCodes = Object.keys(AppState.intervals || {}).sort();
    document.querySelectorAll('[data-fill="shifts"]').forEach(el => {
      const cur = el.value;
      const allOpt = el.dataset.allLabel ? `<option value="">${esc(el.dataset.allLabel)}</option>` : '';
      el.innerHTML = allOpt + shiftCodes.map(c => `<option value="${esc(c)}">Shift ${esc(c)}</option>`).join('');
      el.value = cur && [...el.options].some(o => o.value === cur) ? cur : (el.dataset.allLabel ? '' : (shiftCodes[0] || ''));
    });
    // Fill all product selects
    document.querySelectorAll('[data-fill="products"]').forEach(el => {
      const cur = el.value;
      const allOpt = el.dataset.allLabel ? `<option value="">${esc(el.dataset.allLabel)}</option>` : '';
      el.innerHTML = allOpt + AppState.products.map(p => `<option value="${esc(p.id)}">${esc(p.partNumber)} – ${esc(p.name)}</option>`).join('');
      if (cur) el.value = cur;
    });
    // Fill all fractal selects
    document.querySelectorAll('[data-fill="fractals"]').forEach(el => {
      const cur = el.value;
      const allOpt = el.dataset.allLabel ? `<option value="">${esc(el.dataset.allLabel)}</option>` : '';
      el.innerHTML = allOpt + AppState.fractals.filter(f => f.isActive !== false).map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
      if (cur) el.value = cur;
    });
  },

  setLoading(id, loading = true) {
    const el = document.getElementById(id);
    if (!el) return;
    if (loading) el.classList.add('loading');
    else         el.classList.remove('loading');
  },

  kpiCard(label, value, accent = '') {
    return `<div class="kpi${accent ? ` kpi--${accent}` : ''}"><div class="kpi__lbl">${esc(label)}</div><div class="kpi__val">${esc(String(value))}</div></div>`;
  },

  oeeBar(pct) {
    const cls = pct >= 75 ? 'good' : 'danger';
    return `<div class="oee-bar"><div class="oee-bar__fill oee-bar__fill--${cls}" style="width:${Math.min(pct,100)}%"></div><span class="oee-bar__label">${pct}%</span></div>`;
  },

  adhereBadge(v) {
    return v === 'Y' || v === true
      ? `<span class="badge badge--ok">Y</span>`
      : `<span class="badge badge--fail">N</span>`;
  },

  emptyState(msg, icon = '📋') {
    return `<div class="empty-state"><span class="empty-state__icon">${icon}</span><p>${esc(msg)}</p></div>`;
  },
};

// ─── Admin gate (legacy shim) ─────────────────────────
// The shared-password modal is gone. "Admin access" now simply means
// the signed-in account has the admin role — the server enforces this
// on every admin/master-data endpoint regardless of what the UI shows.
const AdminAuth = {
  async ensure() {
    if (AuthSession.user()?.role === 'admin') return true;
    Toast.err('Admin role required. Ask an administrator to grant access.');
    return false;
  },
};

// ─── CSV parser (same as prototype) ──────────────────
function csvParseLine(line) {
  const out = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (quoted && line[i+1]==='"') { cur+='"'; i++; } else quoted = !quoted; }
    else if (ch === ',' && !quoted) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
function csvParse(text) {
  const lines = String(text||'').split(/\r?\n/).filter(l=>l.trim());
  if (!lines.length) return [];
  const rawH = csvParseLine(lines.shift());
  const headers = rawH.map(h => h.toLowerCase().replace(/[^a-z0-9]/g,''));
  const ix = names => { const arr = Array.isArray(names)?names:[names]; for (const n of arr) { const idx = headers.indexOf(n.toLowerCase().replace(/[^a-z0-9]/g,'')); if (idx>=0) return idx; } return -1; };
  return lines.filter(l=>l.trim()).map(l => ({ c: csvParseLine(l), ix }));
}
// Excel serial date → YYYY-MM-DD
function parsePlanDate(v) {
  const s = String(v||'').trim();
  if (!s) return '';
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) { const [y,m,d]=s.split('-').map(Number); return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`; }
  if (/^\d{5,6}$/.test(s)) { const base=new Date(Date.UTC(1899,11,30)); base.setUTCDate(base.getUTCDate()+Number(s)); return base.toISOString().slice(0,10); }
  return s;
}

// ─── Expose globally ──────────────────────────────────
window.AppState   = AppState;
window.Toast      = Toast;
window.UI         = UI;
window.AdminAuth  = AdminAuth;
window.today      = today;
window.num        = num;
window.esc        = esc;
window.uid        = uid;
window.slotMinutes = slotMinutes;
window.minuteDiff = minuteDiff;
window.dl         = dl;
window.csvParse   = csvParse;
window.csvCell    = csvCell;
window.csvParseLine = csvParseLine;
window.parsePlanDate = parsePlanDate;
window.formatDate = formatDate;
