'use strict';
/**
 * /api/auth/*  — login, refresh (rotating), logout, me, change-password
 * /api/users/* — user administration (users:manage)
 *
 * Session model: short-lived JWT access token (browser memory only)
 * + opaque refresh token in an httpOnly SameSite=Strict cookie scoped
 * to /api/auth. Refresh tokens are hashed at rest, single-use, rotated;
 * reuse of a rotated token revokes the whole family.
 * All auth events land in the existing audit_events table.
 */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const cfg = require('./config');
const svc = require('./service');
const { ROLES, UI_TABS, PERMISSIONS, isValidRole } = require('./permissions');
const { User } = require('../models');
const { auditLog } = require('../middleware');
const { authenticate, authorize } = require('../middleware/auth');
const { validate, F } = require('../middleware/validate');

const COOKIE = 'pt_refresh';
const cookieOpts = () => ({
  httpOnly: true,
  secure: cfg.isProd,
  sameSite: 'strict',
  path: '/api/auth',
  maxAge: cfg.refreshTokenTtlDays * 86400_000,
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 10,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
});

const hashPassword = (plain) => bcrypt.hash(plain, cfg.bcryptRounds);

function sessionPayload(user, accessToken) {
  return {
    accessToken,
    user: user.toSafeJSON(),
    permissions: ROLES[user.role] || [],
    uiTabs: UI_TABS[user.role] || [],
  };
}

// ─── LOGIN ───────────────────────────────────────────
router.post('/auth/login',
  loginLimiter,
  validate.body({
    username: F.pattern(/^[a-zA-Z0-9._-]{3,64}$/, { required: true }),
    password: F.str({ required: true, min: 1, max: 200 }),
  }),
  async (req, res, next) => {
    try {
      const { username, password } = req.body;
      const user = await User.findOne({ where: { username } });
      const deny = () => res.status(401).json({ error: 'Invalid username or password' });

      if (!user || !user.isActive) {
        auditLog('AUTH_LOGIN_FAIL', `user=${username} ip=${req.ip}`, 'anonymous');
        return deny();
      }
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        auditLog('AUTH_LOGIN_LOCKED', `user=${username} ip=${req.ip}`, user.role);
        return res.status(423).json({ error: 'Account temporarily locked. Try again later.' });
      }
      if (!(await bcrypt.compare(password, user.passwordHash))) {
        user.failedLogins += 1;
        if (user.failedLogins >= cfg.maxFailedLogins) {
          user.lockedUntil = new Date(Date.now() + cfg.lockoutMinutes * 60_000);
          user.failedLogins = 0;
          auditLog('AUTH_LOCKOUT', `user=${username} locked ${cfg.lockoutMinutes}min ip=${req.ip}`, user.role);
        }
        await user.save();
        auditLog('AUTH_LOGIN_FAIL', `user=${username} ip=${req.ip}`, user.role);
        return deny();
      }

      user.failedLogins = 0;
      user.lockedUntil = null;
      user.lastLoginAt = new Date();
      await user.save();

      const accessToken = svc.signAccessToken(user);
      const { raw } = await svc.issueRefreshToken(user, req);
      res.cookie(COOKIE, raw, cookieOpts());

      auditLog('AUTH_LOGIN', `user=${username} ip=${req.ip}`, user.role);
      res.json(sessionPayload(user, accessToken));
    } catch (e) { next(e); }
  });

/** Same-origin check for cookie-bearing endpoints. SameSite=Strict
 *  already blocks cross-site cookie sends; this rejects any that slip
 *  through (older browsers, subdomain edge cases). */
function sameOriginOnly(req, res, next) {
  const origin = req.get('origin');
  if (origin && origin !== `${req.protocol}://${req.get('host')}` &&
      !(require('./config').corsOrigins || []).includes(origin)) {
    return res.status(403).json({ error: 'Cross-origin request rejected' });
  }
  next();
}

// ─── REFRESH (rotation) ──────────────────────────────
router.post('/auth/refresh', sameOriginOnly, async (req, res, next) => {
  try {
    const raw = req.cookies?.[COOKIE];
    if (!raw) return res.status(401).json({ error: 'No session' });
    try {
      const { user, accessToken, newRefreshRaw } = await svc.rotateRefreshToken(raw, req);
      res.cookie(COOKIE, newRefreshRaw, cookieOpts());
      res.json(sessionPayload(user, accessToken));
    } catch (e) {
      if (e.code === 'RT_REUSE') auditLog('AUTH_TOKEN_REUSE', `userId=${e.userId} ip=${req.ip} — session family revoked`, 'system');
      res.clearCookie(COOKIE, { path: '/api/auth' });
      return res.status(401).json({ error: 'Session expired, please sign in again' });
    }
  } catch (e) { next(e); }
});

// ─── LOGOUT ──────────────────────────────────────────
router.post('/auth/logout', sameOriginOnly, async (req, res, next) => {
  try {
    await svc.revokeRefreshToken(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: '/api/auth' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ─── CURRENT USER ────────────────────────────────────
router.get('/auth/me', authenticate, (req, res) => {
  res.json(sessionPayload(req.user, null));
});

// ─── CHANGE OWN PASSWORD ─────────────────────────────
router.post('/auth/change-password',
  authenticate,
  validate.body({
    currentPassword: F.str({ required: true, max: 200 }),
    newPassword:     F.str({ required: true, min: cfg.passwordMinLength, max: 200 }),
  }),
  async (req, res, next) => {
    try {
      if (!(await bcrypt.compare(req.body.currentPassword, req.user.passwordHash))) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
      req.user.passwordHash = await hashPassword(req.body.newPassword);
      req.user.tokenVersion += 1;
      await req.user.save();
      await svc.revokeAllForUser(req.user.id);
      auditLog('AUTH_PASSWORD_CHANGE', `user=${req.user.username}`, req.user.role);
      res.json({ ok: true, message: 'Password changed. Please sign in again.' });
    } catch (e) { next(e); }
  });

// ═══ USER ADMINISTRATION (users:manage) ═══════════════
const manage = [authenticate, authorize('users:manage')];

router.get('/users', ...manage, async (req, res, next) => {
  try {
    const users = await User.findAll({ order: [['username', 'ASC']] });
    res.json({ users: users.map(u => u.toSafeJSON()), roles: Object.keys(ROLES), permissions: PERMISSIONS });
  } catch (e) { next(e); }
});

router.post('/users', ...manage,
  validate.body({
    username: F.pattern(/^[a-zA-Z0-9._-]{3,64}$/, { required: true }),
    fullName: F.str({ required: true, max: 128 }),
    email:    F.str({ max: 254 }),
    role:     F.str({ required: true, max: 32 }),
    password: F.str({ required: true, min: cfg.passwordMinLength, max: 200 }),
  }),
  async (req, res, next) => {
    try {
      const { username, fullName, email, role, password } = req.body;
      if (!isValidRole(role)) return res.status(400).json({ error: `Unknown role: ${role}` });
      const existing = await User.findOne({ where: { username } });
      if (existing) return res.status(409).json({ error: 'Username already exists' });
      const user = await User.create({
        username, fullName, email: email || null, role,
        passwordHash: await hashPassword(password),
      });
      auditLog('USER_CREATE', `created=${username} role=${role} by=${req.user.username}`, req.user.role);
      res.status(201).json({ user: user.toSafeJSON() });
    } catch (e) { next(e); }
  });

router.put('/users/:id', ...manage,
  validate.params({ id: F.int({ required: true, min: 1 }) }),
  validate.body({
    fullName: F.str({ max: 128 }),
    email:    F.str({ max: 254 }),
    role:     F.str({ max: 32 }),
    isActive: F.bool(),
    password: F.str({ min: cfg.passwordMinLength, max: 200 }), // admin reset
  }),
  async (req, res, next) => {
    try {
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ error: 'User not found' });
      const { fullName, email, role, isActive, password } = req.body;

      const lastAdminCheck = async () =>
        (await User.count({ where: { role: 'admin', isActive: true } })) <= 1;

      if (role !== undefined) {
        if (!isValidRole(role)) return res.status(400).json({ error: `Unknown role: ${role}` });
        if (user.role === 'admin' && role !== 'admin' && await lastAdminCheck()) {
          return res.status(400).json({ error: 'Cannot demote the last active admin' });
        }
        user.role = role;
      }
      if (isActive !== undefined) {
        if (user.id === req.user.id && isActive === false) {
          return res.status(400).json({ error: 'You cannot deactivate your own account' });
        }
        if (user.role === 'admin' && isActive === false && await lastAdminCheck()) {
          return res.status(400).json({ error: 'Cannot deactivate the last active admin' });
        }
        user.isActive = isActive;
      }
      if (fullName !== undefined) user.fullName = fullName;
      if (email !== undefined)    user.email = email || null;
      if (password !== undefined) user.passwordHash = await hashPassword(password);

      if (role !== undefined || isActive !== undefined || password !== undefined) {
        user.tokenVersion += 1;                 // kill existing sessions
        await svc.revokeAllForUser(user.id);
      }
      await user.save();
      auditLog('USER_UPDATE', `target=${user.username} fields=${Object.keys(req.body).join(',')} by=${req.user.username}`, req.user.role);
      res.json({ user: user.toSafeJSON() });
    } catch (e) { next(e); }
  });

module.exports = router;
