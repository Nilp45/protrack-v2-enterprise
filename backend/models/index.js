'use strict';
/**
 * ProTrack Enterprise — Model Registry
 * ──────────────────────────────────────
 * All models are defined here and registered via sequelize.define().
 * To add a new entity: define it below, add to associations(), export it.
 * To remove an entity: delete its definition and remove its associations.
 * The database adapter is fully transparent to all model logic.
 */

const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// ═══════════════════════════════════════════════════════
//  MASTER DATA MODELS
// ═══════════════════════════════════════════════════════

/**
 * Fractal — top-level production grouping (e.g. HVAC)
 */
const Fractal = sequelize.define('Fractal', {
  id:       { type: DataTypes.STRING, primaryKey: true },
  name:     { type: DataTypes.STRING, allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_active' },
}, { tableName: 'fractals' });

/**
 * ProductionLine — a specific production line (e.g. 2010-MQB)
 */
const ProductionLine = sequelize.define('ProductionLine', {
  id:        { type: DataTypes.STRING, primaryKey: true },
  fractalId: { type: DataTypes.STRING, allowNull: true, field: 'fractal_id' },
  name:      { type: DataTypes.STRING, allowNull: false },
  isActive:  { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_active' },
}, { tableName: 'production_lines' });

/**
 * Product — part catalog with versioned revision history
 */
const Product = sequelize.define('Product', {
  id:          { type: DataTypes.STRING, primaryKey: true },
  partNumber:  { type: DataTypes.STRING, allowNull: false, unique: true, field: 'part_number' },
  name:        { type: DataTypes.STRING, allowNull: false },
  isActive:    { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_active' },
  ct:          { type: DataTypes.FLOAT, defaultValue: 1, comment: 'Current effective cycle time — industrial minutes per unit (e.g. 1.89)' },
  pitchTime:   { type: DataTypes.FLOAT, defaultValue: 1, field: 'pitch_time', comment: 'Industrial minutes per unit at line level' },
  maxManpower: { type: DataTypes.INTEGER, defaultValue: 1, field: 'max_manpower' },
}, { tableName: 'products' });

/**
 * ProductRevision — historical CT/pitch/manpower changes per product
 * Enables date-accurate calculation for historical reports
 */
const ProductRevision = sequelize.define('ProductRevision', {
  id:            { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  productId:     { type: DataTypes.STRING, allowNull: false, field: 'product_id' },
  rev:           { type: DataTypes.STRING, allowNull: false },
  effectiveFrom: { type: DataTypes.DATEONLY, allowNull: false, field: 'effective_from' },
  ct:            { type: DataTypes.FLOAT, allowNull: false, comment: 'Industrial minutes per unit' },
  pitchTime:     { type: DataTypes.FLOAT, allowNull: false, field: 'pitch_time' },
  maxManpower:   { type: DataTypes.INTEGER, allowNull: false, field: 'max_manpower' },
  reason:        { type: DataTypes.STRING, allowNull: true },
  changedAt:     { type: DataTypes.DATE, allowNull: true, field: 'changed_at' },
}, { tableName: 'product_revisions' });

/**
 * DowntimeCategory — master list of downtime reasons
 */
const DowntimeCategory = sequelize.define('DowntimeCategory', {
  id:         { type: DataTypes.STRING, primaryKey: true },
  name:       { type: DataTypes.STRING, allowNull: false },
  department: { type: DataTypes.STRING, allowNull: true },
  // Planned stoppages (breaks, scheduled maintenance, meetings) are
  // excluded from OEE availability loss; unplanned ones count against it.
  isPlanned:  { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_planned' },
  isActive:   { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_active' },
}, { tableName: 'downtime_categories' });

/**
 * ShiftInterval — blueprint for production/break slots per shift
 */
const ShiftInterval = sequelize.define('ShiftInterval', {
  id:           { type: DataTypes.STRING, primaryKey: true },
  shiftCode:    { type: DataTypes.STRING, allowNull: false, field: 'shift_code', comment: 'A | B | C' },
  startTime:    { type: DataTypes.STRING, allowNull: false, field: 'start_time' },
  endTime:      { type: DataTypes.STRING, allowNull: false, field: 'end_time' },
  intervalType: { type: DataTypes.ENUM('PROD', 'BREAK'), allowNull: false, field: 'interval_type' },
  remark:       { type: DataTypes.STRING, allowNull: true },
}, { tableName: 'shift_intervals' });

/**
 * PlantSettings — global plant configuration (single-row)
 */
const PlantSettings = sequelize.define('PlantSettings', {
  id:            { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  plantName:     { type: DataTypes.STRING, defaultValue: '', field: 'plant_name' },
  adminPassword: { type: DataTypes.STRING, defaultValue: 'admin123', field: 'admin_password' },
  // Qty-adherence tolerance for SAR, in percent (±). Default ±10%.
  sarTolerancePct: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 10, field: 'sar_tolerance_pct' },
  // Standard shift length in PRODUCTION minutes, used as the Required-MP
  // basis (420 for a 7-hour shift, 720 for a 12-hour plant). 0 = derive
  // automatically from the shift blueprint.
  standardShiftMinutes: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0, field: 'standard_shift_minutes' },
  // Signed vendor license key (see backend/license/)
  licenseKey:      { type: DataTypes.TEXT, allowNull: true, field: 'license_key' },
}, { tableName: 'plant_settings' });

// ═══════════════════════════════════════════════════════
//  TRANSACTIONAL MODELS
// ═══════════════════════════════════════════════════════

/**
 * Plan — daily production plan per line/product
 */
const Plan = sequelize.define('Plan', {
  id:          { type: DataTypes.STRING, primaryKey: true },
  date:        { type: DataTypes.DATEONLY, allowNull: false },
  lineId:      { type: DataTypes.STRING, allowNull: false, field: 'line_id' },
  productId:   { type: DataTypes.STRING, allowNull: false, field: 'product_id' },
  sequence:    { type: DataTypes.INTEGER, defaultValue: 1 },
  plannedQty:  { type: DataTypes.INTEGER, defaultValue: 0, field: 'planned_qty' },
}, { tableName: 'plans' });

/**
 * ProductionSlot — one submitted hour-slot entry per date/line/shift/hour
 */
const ProductionSlot = sequelize.define('ProductionSlot', {
  id:               { type: DataTypes.STRING, primaryKey: true },
  date:             { type: DataTypes.DATEONLY, allowNull: false },
  lineId:           { type: DataTypes.STRING, allowNull: false, field: 'line_id' },
  shiftCode:        { type: DataTypes.STRING, allowNull: false, field: 'shift_code' },
  timeSlot:         { type: DataTypes.STRING, allowNull: false, field: 'time_slot', comment: 'e.g. 06:15-07:15' },
  availableTime:    { type: DataTypes.FLOAT, defaultValue: 60, field: 'available_time', comment: 'Industrial minutes' },
  plannedSetupTime: { type: DataTypes.FLOAT, defaultValue: 0, field: 'planned_setup_time', comment: 'Industrial minutes' },
  deployedMp:       { type: DataTypes.INTEGER, defaultValue: 0, field: 'deployed_mp', comment: 'Actual deployed manpower' },
  remark:           { type: DataTypes.TEXT, allowNull: true },
  savedAt:          { type: DataTypes.DATE, allowNull: true, field: 'saved_at' },
}, {
  tableName: 'production_slots',
  // One slot per line+shift+hour+day. Prevents a double-clicked Save (or
  // two terminals saving at once) from creating duplicate slots.
  indexes: [{ unique: true, name: 'ux_slot_key', fields: ['date', 'line_id', 'shift_code', 'time_slot'] }],
});

/**
 * SlotItem — individual product entry within a production slot
 */
const SlotItem = sequelize.define('SlotItem', {
  id:            { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  slotId:        { type: DataTypes.STRING, allowNull: false, field: 'slot_id' },
  productId:     { type: DataTypes.STRING, allowNull: false, field: 'product_id' },
  pnSnap:        { type: DataTypes.STRING, comment: 'Part number snapshot at save time' },
  nameSnap:      { type: DataTypes.STRING, comment: 'Product name snapshot at save time' },
  sequence:      { type: DataTypes.INTEGER, defaultValue: 1 },
  planQty:       { type: DataTypes.INTEGER, defaultValue: 0, field: 'plan_qty' },
  hourlyPlanQty: { type: DataTypes.INTEGER, defaultValue: 0, field: 'hourly_plan_qty' },
  actualOk:      { type: DataTypes.INTEGER, defaultValue: 0, field: 'actual_ok' },
  actualNotOk:   { type: DataTypes.INTEGER, defaultValue: 0, field: 'actual_not_ok' },
  ctSnap:        { type: DataTypes.FLOAT, allowNull: false, field: 'ct_snap', comment: 'CT snapshot — industrial minutes' },
  pitchSnap:     { type: DataTypes.FLOAT, defaultValue: 1, field: 'pitch_snap', comment: 'Pitch snapshot — industrial minutes' },
  revisionSnap:  { type: DataTypes.STRING, defaultValue: 'R0', field: 'revision_snap' },
  isUnplanned:   { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_unplanned' },
  nokRemark:     { type: DataTypes.STRING, allowNull: true, field: 'nok_remark', comment: 'Defect category and detail for not-ok qty' },
}, { tableName: 'slot_items' });

/**
 * DowntimeEvent — a single downtime occurrence within a production slot
 */
const DowntimeEvent = sequelize.define('DowntimeEvent', {
  id:        { type: DataTypes.STRING, primaryKey: true },
  slotId:    { type: DataTypes.STRING, allowNull: false, field: 'slot_id' },
  category:  { type: DataTypes.STRING, allowNull: false, comment: 'e.g. Stop at Defect' },
  startTime: { type: DataTypes.STRING, allowNull: false, field: 'start_time' },
  endTime:   { type: DataTypes.STRING, allowNull: false, field: 'end_time' },
  minutes:   { type: DataTypes.FLOAT, allowNull: false, comment: 'Industrial minutes' },
  remark:    { type: DataTypes.TEXT, allowNull: true },
  editedAt:  { type: DataTypes.DATE, allowNull: true, field: 'edited_at' },
}, { tableName: 'downtime_events' });

/**
 * AuditEvent — immutable audit log
 */
const AuditEvent = sequelize.define('AuditEvent', {
  username:  { type: DataTypes.STRING(64), allowNull: true },
  id:        { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  ts:        { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  act:       { type: DataTypes.STRING, allowNull: false, comment: 'e.g. SAVE_ENTRY, CSV_PLAN' },
  detail:    { type: DataTypes.TEXT, allowNull: true },
  userRole:  { type: DataTypes.STRING, allowNull: true, field: 'user_role' },
}, { tableName: 'audit_events' });

/**
 * User — multi-user accounts with RBAC role.
 * Roles: admin | supervisor | ppc | operator | viewer (see auth/permissions.js)
 */
const User = sequelize.define('User', {
  id:           { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  username:     { type: DataTypes.STRING(64), allowNull: false, unique: true },
  fullName:     { type: DataTypes.STRING(128), allowNull: false, field: 'full_name' },
  email:        { type: DataTypes.STRING(254), allowNull: true },
  passwordHash: { type: DataTypes.STRING(100), allowNull: false, field: 'password_hash' },
  role:         { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'viewer' },
  isActive:     { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'is_active' },
  // Brute-force protection
  failedLogins: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'failed_logins' },
  lockedUntil:  { type: DataTypes.DATE, allowNull: true, field: 'locked_until' },
  lastLoginAt:  { type: DataTypes.DATE, allowNull: true, field: 'last_login_at' },
  // Bump to instantly invalidate every outstanding token for this user
  tokenVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'token_version' },
}, { tableName: 'users' });

User.prototype.toSafeJSON = function () {
  const { id, username, fullName, email, role, isActive, lastLoginAt } = this;
  return { id, username, fullName, email, role, isActive, lastLoginAt };
};

/**
 * RefreshToken — stored HASHED (sha256); single-use with rotation.
 * Reuse of a rotated token revokes the whole family (theft response).
 */
const RefreshToken = sequelize.define('RefreshToken', {
  id:        { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId:    { type: DataTypes.INTEGER, allowNull: false, field: 'user_id' },
  tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: 'token_hash' },
  familyId:  { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4, field: 'family_id' },
  expiresAt: { type: DataTypes.DATE, allowNull: false, field: 'expires_at' },
  revokedAt: { type: DataTypes.DATE, allowNull: true, field: 'revoked_at' },
  createdIp: { type: DataTypes.STRING(45), allowNull: true, field: 'created_ip' },
  userAgent: { type: DataTypes.STRING(256), allowNull: true, field: 'user_agent' },
}, { tableName: 'refresh_tokens', timestamps: false });

// ═══════════════════════════════════════════════════════
//  ASSOCIATIONS
//  Modify here when adding/removing relationships.
// ═══════════════════════════════════════════════════════
function defineAssociations() {
  // Fractal ↔ ProductionLine
  Fractal.hasMany(ProductionLine,   { foreignKey: 'fractal_id', as: 'lines' });
  ProductionLine.belongsTo(Fractal, { foreignKey: 'fractal_id', as: 'fractal' });

  // Product ↔ ProductRevision
  Product.hasMany(ProductRevision,         { foreignKey: 'product_id', as: 'revisions' });
  ProductRevision.belongsTo(Product,       { foreignKey: 'product_id', as: 'product' });

  // ProductionSlot ↔ SlotItem
  ProductionSlot.hasMany(SlotItem,         { foreignKey: 'slot_id', as: 'items' });
  SlotItem.belongsTo(ProductionSlot,       { foreignKey: 'slot_id', as: 'slot' });

  // ProductionSlot ↔ DowntimeEvent
  ProductionSlot.hasMany(DowntimeEvent,    { foreignKey: 'slot_id', as: 'downtimes' });
  DowntimeEvent.belongsTo(ProductionSlot,  { foreignKey: 'slot_id', as: 'slot' });

  // User ↔ RefreshToken
  User.hasMany(RefreshToken,   { foreignKey: 'user_id', as: 'refreshTokens', onDelete: 'CASCADE' });
  RefreshToken.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
}

defineAssociations();

// ═══════════════════════════════════════════════════════
//  EXPORTS — add new models here when creating them
// ═══════════════════════════════════════════════════════
module.exports = {
  sequelize,
  // Master
  Fractal,
  ProductionLine,
  Product,
  ProductRevision,
  DowntimeCategory,
  ShiftInterval,
  PlantSettings,
  // Transactional
  Plan,
  ProductionSlot,
  SlotItem,
  DowntimeEvent,
  AuditEvent,
  // Auth
  User,
  RefreshToken,
};
