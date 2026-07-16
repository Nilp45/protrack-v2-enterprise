'use strict';
/**
 * ProTrack Enterprise — Middleware
 */

const { AuditEvent } = require('../models');

// ─── Audit Logger ─────────────────────────────────────
async function auditLog(act, detail, userRole = 'system', username = null) {
  try {
    const max = parseInt(process.env.AUDIT_LOG_MAX || '500', 10);
    await AuditEvent.create({ act, detail: String(detail || ''), userRole, username, ts: new Date() });
    // Trim if over cap
    const count = await AuditEvent.count();
    if (count > max) {
      const oldest = await AuditEvent.findAll({
        order: [['id', 'ASC']],
        limit: count - max,
        attributes: ['id'],
      });
      await AuditEvent.destroy({ where: { id: oldest.map(r => r.id) } });
    }
  } catch (e) {
    console.error('[AuditLog] Failed:', e.message);
  }
}

// ─── Admin Auth ───────────────────────────────────────
// Legacy shared-password check replaced by real authentication + RBAC.
// The export name is kept so existing routes (routes/admin.js,
// routes/master.js) work unchanged — but "admin" now means an
// authenticated user whose role grants admin:manage / masterdata:write.
const { requireAdmin } = require('./auth');

// ─── Global Error Handler ─────────────────────────────
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  console.error('[ProTrack Error]', err);
  const status  = err.status || err.statusCode || 500;
  const message = process.env.NODE_ENV === 'production'
    ? 'An internal error occurred.'
    : (err.message || 'Unknown error');
  res.status(status).json({ error: message });
}

// ─── Not Found ────────────────────────────────────────
function notFound(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}

module.exports = { auditLog, requireAdmin, errorHandler, notFound };
