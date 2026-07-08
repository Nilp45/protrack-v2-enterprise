# ProTrack — Setup Guide (no IT background needed)

This guide gets ProTrack running on your own computer with SQLite (a simple
database stored as a single file — nothing extra to install), so you can test
and validate all functions. At the end, it shows how to switch databases
later for a client, and how to take backups.

---

## Part 1 — One-time installation (about 10 minutes)

**Step 1. Install Node.js**
Go to https://nodejs.org and download the **LTS** version (the button on the
left). Run the installer and click Next through all screens, accepting the
defaults. Node.js is the engine that runs ProTrack.

**Step 2. Unzip the project**
Unzip `protrack-v2-enterprise.zip` somewhere easy to find, for example
`C:\protrack` (Windows) or your home folder (Mac).

**Step 3. Open a terminal in that folder**
On Windows: open the `protrack` folder in File Explorer, click the address
bar, type `cmd` and press Enter. A black window opens — that's the terminal.
On Mac: open Terminal (search "Terminal" in Spotlight), type `cd ` (with a
space), drag the protrack folder into the window, press Enter.

**Step 4. Install the app's components**
In the terminal, type this and press Enter:

```
npm install
```

Wait until it finishes (1–3 minutes). Warnings in yellow are normal.
If you see a red error about "sqlite3" or "build tools", don't worry —
the app automatically falls back to a built-in pure-JavaScript database
driver and works anyway.

**Step 5. Set your admin password**
In the protrack folder, open the file named `.env` with Notepad (Windows)
or TextEdit (Mac). Find this line:

```
ADMIN_BOOTSTRAP_PASSWORD=
```

Type a password after the `=` sign, at least 10 characters, for example:

```
ADMIN_BOOTSTRAP_PASSWORD=MyPlant#2026
```

Save and close the file. The very first time the app starts, it creates
the admin account with this password.

---

## Part 2 — Starting and using the app

**Step 6. Start ProTrack**
In the terminal, type:

```
npm run dev
```

When you see `ProTrack Enterprise running at http://localhost:3000`,
it's ready. Leave this window open — closing it stops the app.

**Step 7. Sign in**
Open your web browser and go to **http://localhost:3000**. Sign in with
username `admin` and the password you set in Step 5.

**Step 8. Create accounts for your team**
Go to the **Admin** tab → **👤 Users**. Create an account for each person
and pick their role. What each role can do:

| Role | Can do |
|---|---|
| operator | Enter production data, view shift view |
| ppc | Upload/edit plans, view reports |
| supervisor | Enter production data, dashboard, reports, PMR |
| viewer | View dashboards and reports only (read-only) |
| admin | Everything, including master data and user accounts |

**Step 9. Test and validate**
Sign out (button in the top bar) and sign in as each test user to confirm
they only see and do what their role allows. The server blocks anything
outside the role even if someone tampers with the browser, so what you
validate here is genuinely enforced.

To stop the app: go to the terminal window and press `Ctrl + C`.
To start it again later: repeat Step 6. Your data is saved automatically.

---

## Part 3 — Your data and backups

All data lives in ONE file in the protrack folder:

```
protrack_enterprise.db
```

**Backing up** = copying this file somewhere safe (a USB drive, network
drive, OneDrive, etc.). Do it while the app is stopped. **Restoring** =
putting a backup copy back in place of the current file. That single file
contains everything: master data, plans, production entries, users, and
the audit trail.

---

## Part 4 — Switching databases later (per client requirement)

SQLite is perfect for testing and for smaller single-server installs. When
a client requires PostgreSQL or Microsoft SQL Server, no code changes are
needed — only the `.env` file changes:

**PostgreSQL:** in the terminal run `npm install pg pg-hstore`, then in
`.env` set `DB_ADAPTER=postgres` and fill in the `PG_HOST`, `PG_DATABASE`,
`PG_USER`, `PG_PASSWORD` lines (the client's IT team will give you these
values). Restart the app — it creates its tables automatically on first run.

**MS SQL Server:** run `npm install tedious`, set `DB_ADAPTER=mssql`, and
fill in the `MSSQL_*` lines the same way.

Data does not move automatically between databases. The Admin panel's
export/import (JSON) can carry master data across; for full production
history, plan the switch before go-live so history starts fresh in the
client's database.

---

## Part 5 — When you go live at a client (hand this part to their IT)

Testing on your laptop is fine with the steps above. A real deployment
needs three extra things, all prepared already in this package: set
`NODE_ENV=production` and generate two long random secrets for
`JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `.env` (command:
`openssl rand -base64 48`, run twice) — the app refuses to start in
production without strong secrets; put it behind HTTPS (their IT will
know how — nginx or IIS reverse proxy); and use a real database
(Part 4). If their IT uses Docker, the `deploy/` folder contains a
ready-made setup that starts the app together with PostgreSQL in one
command. Details are in `UPGRADE.md`.

---

## Quick troubleshooting

**"npm is not recognized"** → Node.js isn't installed or the terminal was
open before installing it. Close the terminal, reopen it, try again.

**Login screen doesn't accept the admin password** → the admin account is
only created on the FIRST start when no users exist yet. If you started
the app before setting the password, stop it, delete
`protrack_enterprise.db` (only if you have no real data yet!), set the
password in `.env`, and start again. Or run:
`npm run seed:admin` after setting `ADMIN_PASSWORD` in the terminal.

**Port 3000 already in use** → another program uses that port. Open `.env`,
change `PORT=3000` to `PORT=3001`, restart, and browse to
http://localhost:3001.

**Forgot the admin password** → if another admin exists, they can reset it
from Admin → Users. If not, contact the developer — the password cannot be
read from the database (it's stored one-way encrypted, by design).
