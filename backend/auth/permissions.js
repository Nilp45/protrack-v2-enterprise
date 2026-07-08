'use strict';
/**
 * ProTrack Enterprise — RBAC (single source of truth)
 *
 * Roles mirror the UI role tabs (operator / ppc / supervisor / admin)
 * plus a read-only "viewer" for managers or big screens on the floor.
 *
 * Extending later (client change requests):
 *   1. Add the new `domain:action` string to PERMISSIONS
 *   2. Grant it to roles in ROLES
 *   3. Tag the new route with authorize('domain:action')
 * Nothing else in the codebase changes.
 */

const PERMISSIONS = {
  'production:read':  'View production slots, shift view, dashboard',
  'production:write': 'Enter/edit production data, downtime, NOT-OK',
  'plans:read':       'View production plans',
  'plans:write':      'Create/edit/delete plans, CSV import',
  'reports:read':     'View reports (OEE, DLE, RSF, Downtime, PVA, PMR) and export',
  'masterdata:write': 'Manage fractals, lines, products, shifts, DT categories, settings',
  'admin:manage':     'Admin panel: audit/DB tools, import/export, clear data',
  'users:manage':     'Create/edit/deactivate user accounts',
};

const ROLES = {
  admin:      Object.keys(PERMISSIONS),
  supervisor: ['production:read', 'production:write', 'plans:read', 'reports:read'],
  ppc:        ['plans:read', 'plans:write', 'production:read', 'reports:read'],
  operator:   ['production:read', 'production:write', 'plans:read'],
  viewer:     ['production:read', 'plans:read', 'reports:read'],
};

/** Which UI role-tabs each account role may open (client-side UX only) */
const UI_TABS = {
  admin:      ['operator', 'ppc', 'supervisor', 'admin'],
  supervisor: ['operator', 'supervisor'],
  ppc:        ['ppc', 'supervisor'],
  operator:   ['operator'],
  viewer:     ['supervisor'],
};

const roleHas    = (role, perm) => Array.isArray(ROLES[role]) && ROLES[role].includes(perm);
const isValidRole = (role) => Object.prototype.hasOwnProperty.call(ROLES, role);

module.exports = { PERMISSIONS, ROLES, UI_TABS, roleHas, isValidRole };
