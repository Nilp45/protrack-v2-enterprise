# ProTrack — Security Posture

A factual summary for IT reviewers and penetration testers. Last
hardening pass: July 2026.

## Application security controls

Authentication uses bcrypt-hashed passwords (12 rounds), 15-minute JWT
access tokens held in browser memory only, and opaque refresh tokens in
httpOnly SameSite=Strict cookies scoped to /api/auth — hashed at rest,
single-use, rotated on every refresh, with reuse treated as theft
(whole session family revoked). Accounts lock for 15 minutes after 5
failed logins; login is additionally rate-limited per IP; authentication
errors do not reveal whether a username exists. Password, role, or
status changes instantly invalidate that user's outstanding sessions.
Cookie-bearing auth endpoints additionally enforce a same-origin check.

Authorization is role-based and enforced server-side on every endpoint
(operator / ppc / supervisor / viewer / admin); hiding UI client-side is
treated as UX only. All database access goes through Sequelize
parameterized queries. Request bodies are size-capped (1 MB JSON) and
validated with a declarative schema (type, range, pattern) that strips
unknown fields; report date ranges are capped at 366 days. All mutating
requests and all auth/security events land in an append-only audit
table with user, IP, and outcome.

Content-Security-Policy locks script execution to same-origin files:
script-src 'self', script-src-attr 'none' — no inline script executes
anywhere. UI interactions run through a data-attribute action runtime
(frontend/js/dom-actions.js) that parses a strict fixed grammar of
whitelisted method calls; it is not eval, and expressions outside the
grammar are rejected and logged. frame-ancestors 'none' prevents
clickjacking; HSTS is enabled in production; x-powered-by is removed;
CORS is same-origin plus an explicit allow-list. Server errors return
generic messages in production while full detail goes to structured
logs with credential redaction.

The vendor license mechanism uses Ed25519 signatures; the application
holds only the public key.

## Deployment requirements (client responsibility)

The application must be served behind HTTPS (reverse proxy — nginx,
IIS, or Traefik; `trust proxy` is preconfigured) and bound to loopback
or an internal network, as the provided Docker deployment does.
Production must run with NODE_ENV=production and ≥32-character random
JWT secrets — the server refuses to boot otherwise — and PostgreSQL
via DB_ADAPTER=postgres, with database credentials and file-system
permissions managed by the client's IT. SQLite is supported for
evaluation only; note that a SQLite file is readable by anyone with
file-system access to the server.

## Known accepted findings (disposition)

`npm audit` reports 9 advisories. Seven are in sqlite3's build-time
toolchain (node-gyp, tar, cacache, make-fetch-happen and related):
these packages execute only while compiling the driver during `npm
install`, never at runtime while serving requests, and production
deployments use PostgreSQL where sqlite3 is not installed at all
(the Docker build installs with --ignore-scripts and pg). The remaining
two concern sequelize/uuid: the uuid advisory affects v3/v5/v6
generation with a caller-supplied buffer, a code path Sequelize does
not use (it generates v4 without a buffer); npm's suggested "fix" is a
downgrade to Sequelize 3 (2016), which would be a regression. These are
re-evaluated at each release; adopting Sequelize 7 when stable clears
the chain.

## Not yet implemented (roadmap candidates)

Multi-factor authentication; configurable password complexity beyond
minimum length; SSO/LDAP integration for enterprise identity; automated
security regression tests in CI. Available on request per client
requirements.

## Responsible disclosure

Report suspected vulnerabilities to the vendor directly; a fix or
mitigation plan is provided before public disclosure. Clients are
welcome to run their own penetration tests against a staging install.
