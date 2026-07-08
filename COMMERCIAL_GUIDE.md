# ProTrack — Commercialization Guide

How to sell, deliver, and get paid for ProTrack, and how the built-in
license system enforces it. Written for you as the vendor; the client
never sees this document or the vendor-tools folder.

## The business model in one paragraph

ProTrack suits an annual license model: an implementation fee for the
first install (covers deployment, master-data setup, and training) plus
a yearly license/AMC fee per plant that covers the license key, support,
and updates. The license key you issue is what makes the yearly fee
enforceable: it carries an expiry date, the app warns the plant 15 days
ahead, runs a 10-day grace period after the due date, and then pauses
daily use until the renewed key is entered. Pricing levels are your
call and depend on your market — the mechanism works the same whether
you charge per plant, per line, or per site.

## The payment → delivery → renewal loop

Step 1 — agree and invoice. Before anything is installed, have a simple
signed agreement covering: what is licensed (ProTrack, per plant), the
annual fee and due date, what support includes (hours, response time),
that the client owns their production data, and that non-payment pauses
use after a grace period without deleting data. Have a local lawyer
turn that list into a one-page contract once; reuse it for every client.

Step 2 — receive payment, issue the key. In the vendor-tools folder run
`node issue-license.js --client "ABC Auto Pvt Ltd" --months 12 --notes
"INV-2026-014"`. It prints the license key and records the client, ID,
and expiry in licenses-issued.csv — that CSV is your renewal register.

Step 3 — deliver and install. Build the client package (next section),
install it on the client's server, start it, sign in with the bootstrap
admin, and the activation screen appears because a fresh install has no
license. Paste the key — the app unlocks and shows "valid till" in the
audit trail. Then do handover: create their user accounts, load master
data, train one operator, one PPC person, and their admin, and leave
them the Setup Guide.

Step 4 — monitor due dates. Run `node check-renewals.js --days 30`
weekly (schedule it in Windows Task Scheduler or cron). It lists every
client due within 30 days and anything overdue — that is your list for
sending renewal invoices. Meanwhile the client's own screen starts
showing an amber banner 15 days before expiry, so both sides see it
coming.

Step 5 — the due date passes. If payment hasn't arrived, the app enters
grace: a red banner tells every user the license expired and how many
grace days remain (default 10 — you choose per key with --grace).
Everything still works during grace. After grace, the app locks: users
can sign in but every screen leads to the activation panel. No data is
deleted, the database file remains on their server, and the moment
payment arrives you issue a fresh key (Step 2), send it by email or
WhatsApp, their admin pastes it, and the plant is running again within
a minute — no site visit needed.

## Building a client delivery package

The client package is the protrack folder EXCLUDING: node_modules,
package-lock.json, any .db/.sqlite file, and your .env (ship .env.example
only). The vendor-tools folder is never part of it — it lives only on
your machine. The public.pem inside backend/license/ IS shipped; it can
verify keys but cannot create them. For each client keep a copy of
exactly what you shipped (a dated zip per client) so support questions
are answerable against the right version.

On the client's server: install Node.js LTS, extract the package, `npm
install`, set the .env (bootstrap admin password, strong JWT secrets via
`openssl rand -base64 48`, NODE_ENV=production for real deployments,
DB_ADAPTER per their IT), and run it as a service so it survives
reboots — on Windows use `npm install -g pm2` then `pm2 start
backend/server.js --name protrack` and `pm2 save`; or use the Docker
setup in deploy/ if their IT prefers containers.

## What the license system does and doesn't guarantee

The keys are cryptographically signed: a client cannot forge, extend, or
edit one — any change breaks the signature, as the app will tell them.
Be clear-eyed about the limits, though: the software runs on the
client's own server, so a determined administrator with full access
could tamper with the installed code itself. The license system is a
firm, professional speed bump that makes non-payment inconvenient and
unambiguous — but your real protection is the signed agreement and the
relationship. In practice, the banner-grace-lock sequence resolves
almost all late payments by itself, because the plant's own operators
see the countdown.

Guard private.pem like a chequebook. If it is ever exposed, run
`node generate-keys.js --force`, copy the new public.pem into the app
for all future deliveries, and re-issue keys to current clients with an
app update.

## Growing from here

When you have more than a handful of clients, two upgrades are worth
making: move the renewal register from CSV into a small dashboard (the
same ProTrack stack can host it), and offer a hosted option where you
run the server and the client only opens a browser — that shifts you to
true subscription revenue and makes the license conversation disappear
entirely. Both are natural extensions of what is already built; ask me
when you get there.
