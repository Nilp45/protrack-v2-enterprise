'use strict';
/**
 * Auth/security configuration. Fails fast in production if secrets are
 * missing or weak — a misconfigured deployment should not boot.
 */
const isProd = process.env.NODE_ENV === 'production';

function required(name, devFallback) {
  const v = process.env[name];
  if (v) return v;
  if (!isProd && devFallback !== undefined) return devFallback;
  throw new Error(`[auth] Missing required environment variable: ${name}`);
}

const cfg = {
  isProd,
  jwtAccessSecret:  required('JWT_ACCESS_SECRET',  'dev-access-secret-change-me'),
  jwtRefreshSecret: required('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me'),
  accessTokenTtl:   process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: parseInt(process.env.REFRESH_TOKEN_TTL_DAYS || '7', 10),
  bcryptRounds:     parseInt(process.env.BCRYPT_ROUNDS || '12', 10),
  maxFailedLogins:  parseInt(process.env.MAX_FAILED_LOGINS || '5', 10),
  lockoutMinutes:   parseInt(process.env.LOCKOUT_MINUTES || '15', 10),
  passwordMinLength: parseInt(process.env.PASSWORD_MIN_LENGTH || '10', 10),
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
};

if (isProd) {
  for (const k of ['jwtAccessSecret', 'jwtRefreshSecret']) {
    if (cfg[k].length < 32) throw new Error(`[auth] ${k} must be at least 32 chars in production (openssl rand -base64 48).`);
  }
}

module.exports = cfg;
