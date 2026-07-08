'use strict';
/**
 * Declarative request validation — rejects bad input at the edge with
 * 400 + field-level messages, and strips anything not in the schema
 * (mass-assignment protection).
 *
 * Usage:
 *   const { validate, F } = require('../middleware/validate');
 *   router.get('/oee', validate.query({
 *     date: F.date(), from: F.date(), to: F.date(),
 *     lineId: F.int({ min: 1 }), shiftCode: F.str({ max: 16 }),
 *   }), handler);
 */

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;

const F = {
  str: (o = {}) => ({ kind: 'str', ...o }),
  int: (o = {}) => ({ kind: 'int', ...o }),
  num: (o = {}) => ({ kind: 'num', ...o }),
  bool: (o = {}) => ({ kind: 'bool', ...o }),
  date: (o = {}) => ({ kind: 'date', ...o }),                  // YYYY-MM-DD
  enum: (values, o = {}) => ({ kind: 'enum', values, ...o }),
  pattern: (re, o = {}) => ({ kind: 'pattern', re, ...o }),
};

function checkField(name, rule, value, errors) {
  if (value === undefined || value === null || value === '') {
    if (rule.required) errors.push(`${name} is required`);
    return undefined;
  }
  const v = String(value);
  switch (rule.kind) {
    case 'str': {
      if (rule.max && v.length > rule.max) { errors.push(`${name} exceeds ${rule.max} chars`); return; }
      if (rule.min && v.length < rule.min) { errors.push(`${name} must be at least ${rule.min} chars`); return; }
      return v;
    }
    case 'int': {
      const n = Number(v);
      if (!Number.isInteger(n)) { errors.push(`${name} must be an integer`); return; }
      if (rule.min !== undefined && n < rule.min) { errors.push(`${name} must be >= ${rule.min}`); return; }
      if (rule.max !== undefined && n > rule.max) { errors.push(`${name} must be <= ${rule.max}`); return; }
      return n;
    }
    case 'num': {
      const n = Number(v);
      if (!Number.isFinite(n)) { errors.push(`${name} must be a number`); return; }
      if (rule.min !== undefined && n < rule.min) { errors.push(`${name} must be >= ${rule.min}`); return; }
      if (rule.max !== undefined && n > rule.max) { errors.push(`${name} must be <= ${rule.max}`); return; }
      return n;
    }
    case 'bool': {
      if (v === 'true' || v === '1') return true;
      if (v === 'false' || v === '0') return false;
      errors.push(`${name} must be a boolean`); return;
    }
    case 'date': {
      if (!RE_DATE.test(v) || isNaN(Date.parse(v))) { errors.push(`${name} must be YYYY-MM-DD`); return; }
      return v;
    }
    case 'enum': {
      if (!rule.values.includes(v)) { errors.push(`${name} must be one of: ${rule.values.join(', ')}`); return; }
      return v;
    }
    case 'pattern': {
      if (!rule.re.test(v)) { errors.push(`${name} has invalid format`); return; }
      return v;
    }
    default: return v;
  }
}

function build(source) {
  return (schema) => (req, res, next) => {
    const input = req[source] || {};
    const errors = [];
    const clean = {};
    for (const [name, rule] of Object.entries(schema)) {
      const out = checkField(name, rule, input[name], errors);
      if (out !== undefined) clean[name] = out;
    }
    if (errors.length) return res.status(400).json({ error: 'Validation failed', details: errors });
    // Express 4: req.query is writable. Express 5: it's a getter — fall
    // back to req.vquery, which handlers can read instead.
    req.vquery = clean;
    try { req[source] = clean; } catch { /* Express 5 read-only query */ }
    next();
  };
}

const validate = { query: build('query'), body: build('body'), params: build('params') };

module.exports = { validate, F };
