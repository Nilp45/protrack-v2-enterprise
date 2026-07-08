'use strict';
/**
 * ProTrack — Authentication & RBAC middleware
 *
 *   authenticate            verify Bearer token, load req.user
 *   authorize(...perms)     403 unless the user's role has ALL permissions
 *   domainGuard(fn)         method-aware guard: GET/HEAD → domain:read,
 *                           writes → domain:write. fn(req) returns the domain,
 *                           so one router can span plans + production.
 *   requireAdmin            drop-in replacement for the old shared-password
 *                           middleware — now enforces real auth + admin:manage.
 */
const { verifyAccessToken } = require('../auth/service');
const { roleHas } = require('../auth/permissions');
const { User } = require('../models');

async function authenticate(req, res, next) {
  try {
    const m = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!m) return res.status(401).json({ error: 'Authentication required' });

    let payload;
    try { payload = verifyAccessToken(m[1]); }
    catch { return res.status(401).json({ error: 'Invalid or expired token' }); }

    const user = await User.findByPk(payload.sub);
    if (!user || !user.isActive) return res.status(401).json({ error: 'Account disabled' });
    if (payload.tv !== user.tokenVersion) return res.status(401).json({ error: 'Session revoked' });

    req.user = user;
    next();
  } catch (e) { next(e); }
}

function authorize(...permissions) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!permissions.every(p => roleHas(req.user.role, p))) {
      return res.status(403).json({ error: 'Insufficient permissions', required: permissions });
    }
    next();
  };
}

function domainGuard(domainFn) {
  return (req, res, next) => {
    const domain = typeof domainFn === 'function' ? domainFn(req) : domainFn;
    const perm = (req.method === 'GET' || req.method === 'HEAD')
      ? `${domain}:read` : `${domain}:write`;
    return authorize(perm)(req, res, next);
  };
}

/** Legacy shim: routes written as router.post('/x', requireAdmin, ...) keep working. */
function requireAdmin(req, res, next) {
  authenticate(req, res, (err) => {
    if (err) return next(err);
    if (res.headersSent) return; // authenticate already replied 401
    authorize('admin:manage')(req, res, next);
  });
}

module.exports = { authenticate, authorize, domainGuard, requireAdmin };
