'use strict';
/**
 * ProTrack Enterprise — API Client
 * ───────────────────────────────────
 * All HTTP calls live here. Pages import only what they need.
 * To add a new endpoint: add a function below.
 * Base URL auto-detects dev vs production.
 */

const API_BASE = window.location.origin;

/* Global activity indicator — every request in every role shows a thin
   progress bar, so a Save or a report never feels like nothing happened. */
let _inFlight = 0;
function _busy(delta) {
  _inFlight = Math.max(0, _inFlight + delta);
  const el = document.getElementById('pt-progress');
  if (el) el.classList.toggle('on', _inFlight > 0);
  document.body?.classList.toggle('pt-busy', _inFlight > 0);
}

async function apiFetch(path, options = {}) {
  _busy(1);
  try {
    return await _apiFetchInner(path, options);
  } finally {
    _busy(-1);
  }
}

async function _apiFetchInner(path, options = {}) {
  const doFetch = () => fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(AuthSession.token() ? { Authorization: `Bearer ${AuthSession.token()}` } : {}),
      ...(options.headers || {}),
    },
  });

  let res = await doFetch();

  // Access token expired → one silent refresh, then retry once
  if (res.status === 401) {
    const ok = await AuthSession.tryRefresh();
    if (!ok) {
      AuthSession.showLogin(() => window.location.reload());
      throw new Error('Session expired — please sign in.');
    }
    res = await doFetch();
  }

  const data = await res.json().catch(() => ({ error: 'Invalid JSON from server' }));
  if (!res.ok) {
    if (data.code === 'LICENSE_LOCKED' && typeof License !== 'undefined') {
      License.check().then(() => License.showLocked());
    }
    const msg = data.details ? `${data.error}: ${data.details.join('; ')}` : (data.error || `HTTP ${res.status}`);
    const err = new Error(msg);
    err.code = data.code;
    err.data = data;
    throw err;
  }
  return data;
}

// ─── Auth & Users ────────────────────────────────────
const Auth = {
  // Legacy — admin status now comes from the signed-in session
  async verifyAdmin() { return apiFetch('/api/admin/verify-password', { method: 'POST' }); },
  changePassword: (body) => apiFetch('/api/auth/change-password', { method: 'POST', body: JSON.stringify(body) }),
};

const UsersAPI = {
  list:   ()         => apiFetch('/api/users'),
  create: (body)     => apiFetch('/api/users',        { method: 'POST', body: JSON.stringify(body) }),
  update: (id, body) => apiFetch(`/api/users/${id}`,  { method: 'PUT',  body: JSON.stringify(body) }),
};

// ─── Master Data ─────────────────────────────────────
const MasterAPI = {
  getSettings:     ()             => apiFetch('/api/master/settings'),
  updateSettings:  (body)         => apiFetch('/api/master/settings',              { method: 'PUT',    body: JSON.stringify(body) }),

  getFractals:     ()             => apiFetch('/api/master/fractals'),
  createFractal:   (body)         => apiFetch('/api/master/fractals',              { method: 'POST',   body: JSON.stringify(body) }),
  updateFractal:   (id, body)     => apiFetch(`/api/master/fractals/${id}`,        { method: 'PUT',    body: JSON.stringify(body) }),
  deleteFractal:   (id)           => apiFetch(`/api/master/fractals/${id}`,        { method: 'DELETE' }),

  getLines:        ()             => apiFetch('/api/master/lines'),
  createLine:      (body)         => apiFetch('/api/master/lines',                 { method: 'POST',   body: JSON.stringify(body) }),
  updateLine:      (id, body)     => apiFetch(`/api/master/lines/${id}`,           { method: 'PUT',    body: JSON.stringify(body) }),
  deleteLine:      (id)           => apiFetch(`/api/master/lines/${id}`,           { method: 'DELETE' }),

  getProducts:     (date)         => apiFetch(`/api/master/products${date ? '?date=' + date : ''}`),
  getProduct:      (id, date)     => apiFetch(`/api/master/products/${id}${date ? '?date=' + date : ''}`),
  createProduct:   (body)         => apiFetch('/api/master/products',              { method: 'POST',   body: JSON.stringify(body) }),
  updateProduct:   (id, body)     => apiFetch(`/api/master/products/${id}`,        { method: 'PUT',    body: JSON.stringify(body) }),
  importProducts:  (rows)         => apiFetch('/api/master/products/bulk-import',  { method: 'POST',   body: JSON.stringify({ rows }) }),

  getDTCats:       ()             => apiFetch('/api/master/downtime-categories'),
  createDTCat:     (body)         => apiFetch('/api/master/downtime-categories',   { method: 'POST',   body: JSON.stringify(body) }),
  updateDTCat:     (id, body)     => apiFetch(`/api/master/downtime-categories/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDTCat:     (id)           => apiFetch(`/api/master/downtime-categories/${id}`, { method: 'DELETE' }),

  getShiftIntervals:  ()          => apiFetch('/api/master/shift-intervals'),
  createInterval:     (body)      => apiFetch('/api/master/shift-intervals',       { method: 'POST',   body: JSON.stringify(body) }),
  updateInterval:     (id, body)  => apiFetch(`/api/master/shift-intervals/${id}`, { method: 'PUT',    body: JSON.stringify(body) }),
  deleteInterval:     (id)        => apiFetch(`/api/master/shift-intervals/${id}`, { method: 'DELETE' }),
  bulkSaveIntervals:  (shiftCode, intervals) =>
    apiFetch('/api/master/shift-intervals/bulk-save', { method: 'POST', body: JSON.stringify({ shiftCode, intervals }) }),

  exportMaster:    ()             => apiFetch('/api/master/export'),
};

// ─── Production ──────────────────────────────────────
const ProductionAPI = {
  getPlans:        (params)       => apiFetch('/api/production/plans?'         + new URLSearchParams(cleanParams(params))),
  savePlan:        (body)         => apiFetch('/api/production/plans/save',     { method: 'POST', body: JSON.stringify(body) }),
  addPlan:         (body)         => apiFetch('/api/production/plans',          { method: 'POST', body: JSON.stringify(body) }),
  updatePlan:      (id, body)     => apiFetch(`/api/production/plans/${id}`,    { method: 'PATCH', body: JSON.stringify(body) }),
  deletePlan:      (id)           => apiFetch(`/api/production/plans/${id}`,    { method: 'DELETE' }),
  csvImportPlans:  (rows, replace) => apiFetch('/api/production/plans/csv-import', { method: 'POST', body: JSON.stringify({ rows, replace: !!replace }) }),

  getSlots:        (params)       => apiFetch('/api/production/slots?'          + new URLSearchParams(cleanParams(params))),
  saveSlot:        (body)         => apiFetch('/api/production/save-slot',       { method: 'POST', body: JSON.stringify(body) }),
  getAllocation:   (params)       => apiFetch('/api/production/plan-allocation?' + new URLSearchParams(cleanParams(params))),
  getShiftView:    (params)       => apiFetch('/api/production/shift-view?'     + new URLSearchParams(cleanParams(params))),
  getDashboard:    (params)       => apiFetch('/api/production/dashboard?'      + new URLSearchParams(cleanParams(params))),

  editDowntime:    (id, body)     => apiFetch(`/api/production/downtime/${id}`, { method: 'PUT',    body: JSON.stringify(body) }),
  deleteDowntime:  (id)           => apiFetch(`/api/production/downtime/${id}`, { method: 'DELETE' }),
};

// ─── Reports ─────────────────────────────────────────
// cleanParams strips undefined/empty values so URLSearchParams never sends "undefined" as a string
function cleanParams(p) {
  return Object.fromEntries(Object.entries(p).filter(([,v]) => v !== undefined && v !== '' && v !== null));
}

const ReportsAPI = {
  oee:          (params) => apiFetch('/api/reports/oee?'           + new URLSearchParams(cleanParams(params))),
  labour:       (params) => apiFetch('/api/reports/labour?'        + new URLSearchParams(cleanParams(params))),
  sar:          (params) => apiFetch('/api/reports/sar?'           + new URLSearchParams(cleanParams(params))),
  rsf:          (params) => apiFetch('/api/reports/sar?'           + new URLSearchParams(cleanParams(params))),
  downtime:     (params) => apiFetch('/api/reports/downtime?'      + new URLSearchParams(cleanParams(params))),
  planVsActual: (params) => apiFetch('/api/reports/plan-vs-actual?'+ new URLSearchParams(cleanParams(params))),
  pmr:          (params) => apiFetch('/api/reports/pmr?'           + new URLSearchParams(cleanParams(params))),
};

// ─── Admin ───────────────────────────────────────────
const AdminAPI = {
  getAudit:        (params) => apiFetch('/api/admin/audit?'        + new URLSearchParams(cleanParams(params))),
  getHealth:       ()       => apiFetch('/api/admin/health'),
  clearProduction: (body)   => apiFetch('/api/admin/clear-production', { method: 'POST', body: JSON.stringify(body) }),
  importJson:      (body)   => apiFetch('/api/admin/import-json',      { method: 'POST', body: JSON.stringify(body) }),
};

window.API      = { MasterAPI, ProductionAPI, ReportsAPI, AdminAPI, Auth, UsersAPI };
window.apiFetch = apiFetch;
