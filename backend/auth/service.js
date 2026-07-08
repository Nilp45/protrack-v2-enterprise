'use strict';
/**
 * Auth service — token issuance, rotation, revocation.
 *
 * Model: short-lived JWT access token (held in browser memory only)
 * + long-lived opaque refresh token (httpOnly, SameSite=Strict cookie).
 * Refresh tokens are hashed at rest, single-use, and rotated. Reuse of
 * a rotated token revokes the whole token family (theft response,
 * per OWASP session-management guidance).
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const env = require('./config');
const { User, RefreshToken } = require('../models');

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function signAccessToken(user) {
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role, tv: user.tokenVersion },
    env.jwtAccessSecret,
    { expiresIn: env.accessTokenTtl, issuer: 'protrack' }
  );
}

function verifyAccessToken(token) {
  return jwt.verify(token, env.jwtAccessSecret, { issuer: 'protrack' });
}

async function issueRefreshToken(user, req, familyId = null) {
  const raw = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 86400_000);
  const rec = await RefreshToken.create({
    userId: user.id,
    tokenHash: sha256(raw),
    familyId: familyId || crypto.randomUUID(),
    expiresAt,
    createdIp: req.ip,
    userAgent: (req.get('user-agent') || '').slice(0, 256),
  });
  return { raw, record: rec };
}

/**
 * Rotate a refresh token. Returns { user, accessToken, newRefreshRaw }
 * Throws { code } on failure so the route can audit precisely.
 */
async function rotateRefreshToken(rawToken, req) {
  const rec = await RefreshToken.findOne({ where: { tokenHash: sha256(rawToken) } });
  if (!rec) { const e = new Error('Unknown refresh token'); e.code = 'RT_UNKNOWN'; throw e; }

  if (rec.revokedAt) {
    // Token reuse ⇒ assume theft ⇒ kill the whole family
    await RefreshToken.update(
      { revokedAt: new Date() },
      { where: { familyId: rec.familyId, revokedAt: null } }
    );
    const e = new Error('Refresh token reuse detected'); e.code = 'RT_REUSE'; e.userId = rec.userId;
    throw e;
  }
  if (rec.expiresAt < new Date()) { const e = new Error('Refresh token expired'); e.code = 'RT_EXPIRED'; throw e; }

  const user = await User.findByPk(rec.userId);
  if (!user || !user.isActive) { const e = new Error('User inactive'); e.code = 'RT_USER_INACTIVE'; throw e; }

  // Single-use: revoke old, issue replacement in the same family
  rec.revokedAt = new Date();
  await rec.save();
  const { raw } = await issueRefreshToken(user, req, rec.familyId);

  return { user, accessToken: signAccessToken(user), newRefreshRaw: raw };
}

async function revokeRefreshToken(rawToken) {
  if (!rawToken) return;
  await RefreshToken.update(
    { revokedAt: new Date() },
    { where: { tokenHash: sha256(rawToken), revokedAt: null } }
  );
}

async function revokeAllForUser(userId) {
  await RefreshToken.update({ revokedAt: new Date() }, { where: { userId, revokedAt: null } });
}

/** Housekeeping — call from a daily cron/systemd timer if desired */
async function purgeExpired() {
  return RefreshToken.destroy({ where: { expiresAt: { [Op.lt]: new Date() } } });
}

module.exports = {
  signAccessToken, verifyAccessToken,
  issueRefreshToken, rotateRefreshToken,
  revokeRefreshToken, revokeAllForUser, purgeExpired,
};
