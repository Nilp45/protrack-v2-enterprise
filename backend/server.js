'use strict';
/**
 * ProTrack Enterprise — Server Entry Point
 * ─────────────────────────────────────────
 * Boots Express, syncs the database, mounts all route modules.
 *
 * To add a new feature module:
 *   1. Create backend/routes/myfeature.js
 *   2. require() it below and app.use('/api/myfeature', myRoutes)
 */
require('dotenv').config();

const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const morgan       = require('morgan');
const path         = require('path');
const cookieParser = require('cookie-parser');
const rateLimit    = require('express-rate-limit');

const { sequelize, User, ProductionSlot, SlotItem, DowntimeEvent } = require('./models');
const { errorHandler, notFound } = require('./middleware');
const { authenticate, authorize, domainGuard } = require('./middleware/auth');
const authConfig = require('./auth/config');

// ─── Route modules ─────────────────────────────────────
const masterRoutes     = require('./routes/master');
const productionRoutes = require('./routes/production');
const reportsRoutes    = require('./routes/reports');
const adminRoutes      = require('./routes/admin');
const authRoutes       = require('./auth/routes');
const { router: licenseRoutes, licenseGate } = require('./license/routes');

// ─── Express setup ─────────────────────────────────────
const app  = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// Disable ETag on all responses (prevents 304 stale-cache issues)
app.set('etag', false);
// Behind nginx/ALB: trust one proxy hop so req.ip and secure cookies work
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers. Script execution is locked to same-origin files
// only (no inline, no attributes) — injected markup cannot run script.
// Inline STYLES remain allowed; the UI styles elements inline, and
// style injection is a far lower-risk vector.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Hardened: no inline script executes anywhere. All interactions
      // go through the data-action runtime (frontend/js/dom-actions.js),
      // which parses a strict call grammar — never eval.
      scriptSrc:  ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc:   ["'self'", "'unsafe-inline'"],
      imgSrc:     ["'self'", 'data:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      // Only force-upgrade to HTTPS in production; during testing the
      // app runs over plain http (localhost or plant LAN).
      ...(process.env.NODE_ENV === 'production' ? {} : { upgradeInsecureRequests: null }),
    },
  },
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
}));

// CORS: the app's own origin is always allowed (however it's reached —
// localhost, a LAN IP, or a domain). Extra browser origins can be added
// via CORS_ORIGINS. Foreign origins simply get no CORS headers, so the
// browser blocks them — no server error is thrown.
app.use(cors((req, cb) => {
  const origin = req.headers.origin;
  const sameOrigin = !origin || origin === `${req.protocol}://${req.get('host')}`;
  const allowed = sameOrigin || authConfig.corsOrigins.includes(origin);
  cb(null, { origin: allowed, credentials: true });
}));

app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Rate limit all API traffic (generous for shop-floor polling dashboards)
app.use('/api', rateLimit({
  windowMs: 60_000, max: 600,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests, slow down.' },
}));

// ─── Health probes (unauthenticated by design) ─────────
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/readyz', async (req, res) => {
  try { await sequelize.authenticate(); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false }); }
});

// ─── API Routes ────────────────────────────────────────
// License gate: when the license is locked, only auth, license
// activation and data export continue to work. Data is never deleted.
app.use('/api', licenseGate);

// Auth + user management (login/refresh are the only open endpoints)
app.use('/api', authRoutes);
app.use('/api', licenseRoutes);

// Master data: any signed-in user may read (the UI needs lines/products
// to render); writes are guarded per-route inside master.js.
app.use('/api/master', authenticate, masterRoutes);

// Production router hosts two domains: /plans/* (PPC) and everything
// else (shop-floor entry). GET→domain:read, writes→domain:write.
app.use('/api/production',
  authenticate,
  domainGuard(req => (req.path.startsWith('/plans') ? 'plans' : 'production')),
  productionRoutes);

app.use('/api/reports', authenticate, authorize('reports:read'), reportsRoutes);

// Admin routes carry their own requireAdmin guard per-route.
app.use('/api/admin', adminRoutes);

// ─── Frontend static files ─────────────────────────────
const frontendDir = path.join(__dirname, '../frontend');
app.use(express.static(frontendDir, { etag: false, lastModified: false }));

// SPA fallback (Express 5 syntax)
app.get('/{*path}', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(frontendDir, 'index.html'));
});

// ─── Error handling ────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ─── Boot ──────────────────────────────────────────────
async function boot() {
  try {
    // If using the sql.js fallback driver, pre-load the WASM before sync
    if (sequelize.__useNative === false) {
      const sqlInit = require('./lib/sqlInit');
      await sqlInit();
    }

    // alter:true safely adds new columns without dropping data (dev mode).
    // For production Postgres/MSSQL, use proper migrations instead.
    // alter:true breaks SQLite when columns already exist — use false (safe: creates missing tables only)
    // SQLite: WAL journaling lets readers work while a write is in
    // progress, and busy_timeout makes a concurrent write wait rather
    // than fail instantly. Both markedly reduce "database is locked"
    // when several operators save at the same moment.
    if ((process.env.DB_ADAPTER || 'sqlite') === 'sqlite') {
      try {
        await sequelize.query('PRAGMA journal_mode = WAL;');
        await sequelize.query('PRAGMA busy_timeout = 8000;');
        await sequelize.query('PRAGMA synchronous = NORMAL;');
      } catch (e) { console.warn('[DB] pragma:', e.message); }
    }

    // ── PRE-SYNC REPAIR ───────────────────────────────
    // sync() will create the unique slot index, which fails if the
    // database already holds duplicate slots (created by a double-clicked
    // Save before that guard existed). Merge them first, keeping the most
    // recently saved slot, so the index can be applied cleanly.
    try {
      const [dupes] = await sequelize.query(`
        SELECT date, line_id, shift_code, time_slot, COUNT(*) AS n
        FROM production_slots
        GROUP BY date, line_id, shift_code, time_slot
        HAVING COUNT(*) > 1`);
      for (const d of (dupes || [])) {
        const [rows] = await sequelize.query(
          `SELECT id FROM production_slots
           WHERE date = ? AND line_id = ? AND shift_code = ? AND time_slot = ?
           ORDER BY saved_at DESC`,
          { replacements: [d.date, d.line_id, d.shift_code, d.time_slot] });
        const keep = rows[0]?.id;
        const drop = rows.slice(1).map(r => r.id);
        for (const id of drop) {
          await sequelize.query('DELETE FROM slot_items     WHERE slot_id = ?', { replacements: [id] });
          await sequelize.query('DELETE FROM downtime_events WHERE slot_id = ?', { replacements: [id] });
          await sequelize.query('DELETE FROM production_slots WHERE id = ?',     { replacements: [id] });
        }
        if (drop.length)
          console.log(`🔧 Merged ${drop.length} duplicate slot(s) for ${d.date} ${d.line_id} ${d.time_slot} (kept ${keep})`);
      }
    } catch (_) { /* fresh database — table does not exist yet */ }

    await sequelize.sync({ alter: false });

    // Lightweight auto-migration: sync() creates missing TABLES but not
    // missing COLUMNS. Add any new columns to existing databases here so
    // upgrades never require deleting data.
    const qi = sequelize.getQueryInterface();
    const addColumnIfMissing = async (table, column, spec) => {
      try {
        const desc = await qi.describeTable(table);
        if (!desc[column]) {
          await qi.addColumn(table, column, spec);
          console.log(`🔧 Migrated: added ${table}.${column}`);
        }
      } catch (_) { /* table not created yet — sync just made it with the column */ }
    };
    const { DataTypes } = require('sequelize');
    await addColumnIfMissing('downtime_categories', 'is_planned',
      { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    await addColumnIfMissing('plant_settings', 'sar_tolerance_pct',
      { type: DataTypes.FLOAT, allowNull: false, defaultValue: 10 });
    await addColumnIfMissing('plant_settings', 'license_key',
      { type: DataTypes.TEXT, allowNull: true });
    await addColumnIfMissing('audit_events', 'username',
      { type: DataTypes.STRING(64), allowNull: true });
    await addColumnIfMissing('plant_settings', 'standard_shift_minutes',
      { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 });

    // sync() adds the unique slot index to NEW tables; existing tables
    // need it added explicitly (duplicates were merged before sync).
    try {
      const idx = await qi.showIndex('production_slots').catch(() => []);
      if (!idx.some(i => i.name === 'ux_slot_key')) {
        await qi.addIndex('production_slots', {
          name: 'ux_slot_key', unique: true,
          fields: ['date', 'line_id', 'shift_code', 'time_slot'],
        });
        console.log('🔧 Migrated: unique slot index added');
      }
    } catch (e) { console.warn('[migrate] slot index:', e.message); }


    console.log(`✅ Database synced [${process.env.DB_ADAPTER || 'sqlite'}]`);

    // First-run bootstrap: create the initial admin from env if no users
    // exist yet. After that, manage accounts via /api/users (admin role).
    const userCount = await User.count();
    if (userCount === 0) {
      const pw = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      if (pw && pw.length >= parseInt(process.env.PASSWORD_MIN_LENGTH || '10', 10)) {
        const bcrypt = require('bcryptjs');
        await User.create({
          username: process.env.ADMIN_BOOTSTRAP_USERNAME || 'admin',
          fullName: 'System Administrator',
          role: 'admin',
          passwordHash: await bcrypt.hash(pw, parseInt(process.env.BCRYPT_ROUNDS || '12', 10)),
        });
        console.log(`👤 Bootstrap admin "${process.env.ADMIN_BOOTSTRAP_USERNAME || 'admin'}" created from env.`);
      } else {
        console.warn('⚠️  No users exist and ADMIN_BOOTSTRAP_PASSWORD is not set (min 10 chars).');
        console.warn('    Set it in .env and restart, or run: npm run seed:admin');
      }
    }

    app.listen(PORT, () => {
      console.log(`\n🚀 ProTrack Enterprise running at http://localhost:${PORT}`);
      console.log(`   Environment : ${process.env.NODE_ENV || 'development'}`);
      console.log(`   Database    : ${process.env.DB_ADAPTER || 'sqlite'}`);
      if (process.env.DB_ADAPTER === 'sqlite' || !process.env.DB_ADAPTER) {
        console.log(`   DB file     : ${sequelize.__dbPath}`);
      }
      console.log(`\n   Open your browser → http://localhost:${PORT}\n`);
    });

  } catch (err) {
    console.error('❌ Boot failed:', err.message);
    console.error(err.stack);
    process.exit(1);
  }
}

boot();
