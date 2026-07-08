'use strict';
/**
 * ProTrack — License engine (client side)
 * ════════════════════════════════════════
 * Licenses are Ed25519-SIGNED tokens issued by the vendor's private key
 * (vendor-tools/issue-license.js — NEVER shipped to clients). This app
 * carries only the PUBLIC key, so a client cannot forge or extend a key.
 *
 * Key format:  base64url(payloadJSON) + "." + base64url(signature)
 * Payload:     { licenseId, client, product, issuedAt, validTill,
 *                graceDays, notes }
 *
 * Lifecycle enforced by licenseGate (middleware):
 *   ACTIVE    today ≤ validTill − warnDays        → normal
 *   EXPIRING  within warnDays of validTill        → admin banner
 *   GRACE     validTill passed, within graceDays  → banner for everyone
 *   LOCKED    grace exhausted                     → API blocked except:
 *             login/refresh/logout/me, license view+activate, data export.
 *             DATA IS NEVER DELETED — lock only stops daily use.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WARN_DAYS = 15;

let _publicKey = null;
try {
  _publicKey = crypto.createPublicKey(
    fs.readFileSync(path.join(__dirname, 'public.pem'), 'utf8'));
} catch {
  console.warn('⚠️  [license] public.pem missing — license system DISABLED (dev mode).');
}

const b64uToBuf = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Parse + verify a license string. Returns { ok, payload?, error? } */
function verifyKey(keyString) {
  if (!_publicKey) return { ok: false, error: 'License system not initialised (public key missing).' };
  try {
    const clean = String(keyString || '').trim().replace(/\s+/g, '');
    const [p64, s64] = clean.split('.');
    if (!p64 || !s64) return { ok: false, error: 'Malformed license key.' };
    const payloadBuf = b64uToBuf(p64);
    const valid = crypto.verify(null, payloadBuf, _publicKey, b64uToBuf(s64));
    if (!valid) return { ok: false, error: 'License signature is invalid.' };
    const payload = JSON.parse(payloadBuf.toString('utf8'));
    if (!payload.validTill || !/^\d{4}-\d{2}-\d{2}$/.test(payload.validTill)) {
      return { ok: false, error: 'License has no valid expiry date.' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'Could not read license key.' };
  }
}

/** Compute lifecycle status from a verified payload. */
function statusOf(payload, today = new Date()) {
  const d0 = new Date(`${payload.validTill}T23:59:59`);
  const graceDays = Number.isFinite(+payload.graceDays) ? +payload.graceDays : 10;
  const graceEnd = new Date(d0.getTime() + graceDays * 86400_000);
  const daysLeft = Math.ceil((d0 - today) / 86400_000);

  let state;
  if (today <= d0)            state = daysLeft <= WARN_DAYS ? 'EXPIRING' : 'ACTIVE';
  else if (today <= graceEnd) state = 'GRACE';
  else                        state = 'LOCKED';

  return {
    state,
    daysLeft,                                   // negative once past due
    graceDaysLeft: state === 'GRACE' ? Math.ceil((graceEnd - today) / 86400_000) : 0,
    validTill: payload.validTill,
    graceDays,
    client: payload.client || '',
    licenseId: payload.licenseId || '',
  };
}

module.exports = { verifyKey, statusOf, WARN_DAYS, enabled: () => !!_publicKey };
