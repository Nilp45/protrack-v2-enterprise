'use strict';
/**
 * License gate + /api/license routes.
 * The gate sits in front of /api. When LOCKED it blocks everything except
 * the allow-list below, returning 402 with code LICENSE_LOCKED so the
 * frontend can show the activation screen. Data export stays available —
 * the client's data is theirs regardless of payment status.
 */
const router = require('express').Router();
const { verifyKey, statusOf, enabled } = require('./engine');
const { PlantSettings } = require('../models');
const { authenticate, authorize } = require('../middleware/auth');
const { auditLog } = require('../middleware');

let _cache = { at: 0, status: null };
const CACHE_MS = 60_000;

async function currentStatus() {
  if (!enabled()) return { state: 'ACTIVE', devMode: true, validTill: null };
  if (Date.now() - _cache.at < CACHE_MS && _cache.status) return _cache.status;

  const s = await PlantSettings.findOne();
  const key = s?.licenseKey || '';
  let status;
  if (!key) {
    status = { state: 'LOCKED', reason: 'NO_LICENSE', validTill: null };
  } else {
    const v = verifyKey(key);
    status = v.ok ? statusOf(v.payload) : { state: 'LOCKED', reason: v.error };
  }
  _cache = { at: Date.now(), status };
  return status;
}

function clearCache() { _cache = { at: 0, status: null }; }

// Paths that must keep working even when locked
// Note on data ownership: the database file itself lives on the CLIENT's
// server, so their data is physically theirs whatever the license state.
const ALLOW = [
  '/auth/login', '/auth/refresh', '/auth/logout', '/auth/me',
  '/license', '/license/activate',
];

async function licenseGate(req, res, next) {
  try {
    const st = await currentStatus();
    if (st.state !== 'LOCKED') return next();
    if (ALLOW.some(p => req.path === p || req.path.startsWith(p + '/'))) return next();
    return res.status(402).json({
      error: st.reason === 'NO_LICENSE'
        ? 'No license installed. An administrator must activate ProTrack with a license key.'
        : 'License expired. Ask your administrator to enter the renewed license key.',
      code: 'LICENSE_LOCKED',
    });
  } catch (e) { next(e); }
}

// ── Status (any signed-in user; admins see full detail) ──
router.get('/license', authenticate, async (req, res, next) => {
  try {
    const st = await currentStatus();
    res.json(st);
  } catch (e) { next(e); }
});

// ── Activate / renew (admin) ──
router.post('/license/activate', authenticate, authorize('admin:manage'), async (req, res, next) => {
  try {
    const { key } = req.body || {};
    const v = verifyKey(key);
    if (!v.ok) return res.status(400).json({ error: v.error });

    const st = statusOf(v.payload);
    if (st.state === 'LOCKED') {
      return res.status(400).json({ error: `This key expired on ${st.validTill} (grace included). Ask your vendor for a current key.` });
    }
    let s = await PlantSettings.findOne();
    if (!s) s = await PlantSettings.create({});
    s.licenseKey = String(key).trim();
    await s.save();
    clearCache();
    auditLog('LICENSE_ACTIVATE', `id=${st.licenseId} client=${st.client} validTill=${st.validTill} by=${req.user.username}`, req.user.role);
    res.json({ ok: true, status: st });
  } catch (e) { next(e); }
});

module.exports = { router, licenseGate, currentStatus, clearCache };
