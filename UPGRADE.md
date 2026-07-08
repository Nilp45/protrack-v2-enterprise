# ProTrack Enterprise — Upgrade Notes (v2: multi-user auth, RBAC, security hardening)

This upgrade replaces the shared admin password with real per-user accounts, role-based access control, hardened HTTP security, request validation, and a production deployment path — without changing any calculation, reporting, or data-entry logic. All existing production data is untouched; two new tables (`users`, `refresh_tokens`) are created automatically on first boot.

## Running it

Development stays the same: `npm install`, then `npm run dev`. On first boot with an empty users table, the server creates the initial admin from `ADMIN_BOOTSTRAP_USERNAME` / `ADMIN_BOOTSTRAP_PASSWORD` in `.env` (min 10 characters); alternatively run `npm run seed:admin` with `ADMIN_PASSWORD` set. Sign in, open Admin → Users, and create accounts for operators, PPC, and supervisors. For production, generate real secrets (`openssl rand -base64 48` for each of `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`) — the server refuses to boot in production with missing or weak secrets — and either switch `DB_ADAPTER=postgres` with the `PG_*` variables, or use `deploy/docker-compose.yml` which brings up the app with Postgres 16, health checks, and loopback-only binding for a TLS reverse proxy in front.

## How authentication works now

Login returns a 15-minute JWT access token held only in browser memory, plus an opaque refresh token in an httpOnly SameSite=Strict cookie scoped to `/api/auth`. Refresh tokens are stored hashed, are single-use, and rotate on every refresh; reuse of a rotated token is treated as theft and revokes the whole session family. Passwords are bcrypt-hashed; accounts lock for 15 minutes after 5 failed attempts; login is rate-limited per IP; error messages never reveal whether a username exists. Changing a password, resetting one, changing a role, or disabling an account instantly invalidates that user's existing sessions. Every auth event and security action is written to the existing `audit_events` table, so the Admin → Audit/DB page shows logins, lockouts, token-reuse alerts, and user administration alongside the production entries it already showed.

## Roles

Five roles ship, matching the UI tabs: `admin` (everything), `supervisor` (production entry + shift view + reports), `ppc` (planning + reports), `operator` (production entry only), and `viewer` (read-only dashboards/reports). The single source of truth is `backend/auth/permissions.js` — when the client requests a new module later, add its `domain:action` strings there, grant them to roles, and tag the new routes with `authorize('domain:action')`; nothing else changes. The role tabs each account sees, and which tab it lands on after login, come from the same file (`UI_TABS`).

## What changed where

Backend: `auth/` (config, permissions, token service, auth+user routes) and `middleware/auth.js` (authenticate, authorize, domainGuard) are new; `middleware/validate.js` adds declarative query/body validation, applied to every report endpoint along with a 366-day range cap. `middleware/index.js` keeps its exports but `requireAdmin` now enforces real authentication + the admin role, so `routes/master.js` and `routes/admin.js` needed no changes; `routes/admin.js`'s `verify-password` endpoint no longer compares a shared password. `server.js` adds cookie parsing, API rate limiting, a Content-Security-Policy (previously disabled), a CORS allow-list, `trust proxy`, `/healthz` + `/readyz` probes, route guards, and the first-run admin bootstrap. `models/index.js` gains `User` and `RefreshToken`.

Frontend: `js/auth.js` (new, loaded first) manages the session, login screen, silent refresh, the user chip with sign-out, and role-tab visibility; `js/api.js`'s `apiFetch` attaches the Bearer token and retries once through a refresh on 401 — every existing module works unchanged through this one seam. The admin password modal in `app.js` became a role check, and Admin → Users (`js/modules/users.js`) is a new page for account management.

## Deferred items worth knowing about

`sequelize.sync()` still creates schema in development; for production Postgres, adopt migrations (`umzug` or `sequelize-cli`) before the schema evolves further. The CSP currently allows `'unsafe-inline'` scripts because the UI uses inline `onclick` handlers — moving those to `addEventListener` would let you drop it. See the improvement list from the review for the full set.
