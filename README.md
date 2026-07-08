# ProTrack Enterprise

Production Monitoring System — Enterprise Edition  
Migrated from single-file prototype to a full Node.js + Sequelize + REST API stack.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and configure environment
cp .env.example .env
# Edit .env — set DB_ADAPTER, SQLITE_PATH, PORT, ADMIN_PASSWORD

# 3. Start the server (auto-creates DB tables on first boot)
npm start

# 4. Open browser
http://localhost:3000

# 5. (Optional) Import your existing prototype data
# Go to Admin → Import JSON and upload MasterData.json + CurrentSixMonthDatabase JSON
```

---

## Project Structure

```
protrack/
├── backend/
│   ├── server.js              # Express entry point — add new route modules here
│   ├── config/
│   │   ├── database.js        # DB adapter config (sqlite/postgres/mssql)
│   │   └── calcEngine.js      # All OEE/DLE/RSF/PMR math — pure functions, no DB
│   ├── lib/
│   │   ├── sqlInit.js         # sql.js WASM boot (called before sequelize.sync)
│   │   └── sqljsDialect.js    # Pure-JS sqlite shim (no native binaries needed)
│   ├── middleware/
│   │   └── index.js           # Auth, audit logger, error handler
│   ├── models/
│   │   └── index.js           # All Sequelize models + associations
│   ├── routes/
│   │   ├── master.js          # /api/master/* — plant, fractals, lines, products, slots, DT cats
│   │   ├── production.js      # /api/production/* — plans, hour entries, downtime
│   │   ├── reports.js         # /api/reports/* — OEE, DLE, RSF, PMR, Plan vs Actual, DT Pareto
│   │   └── admin.js           # /api/admin/* — audit, health, clear data, JSON import
│   └── scripts/
│       └── initDb.js          # node backend/scripts/initDb.js [--seed]
└── frontend/
    ├── index.html             # SPA shell — all pages defined here
    ├── css/style.css          # Full industrial dark-navy design system
    └── js/
        ├── api.js             # All HTTP calls in one place
        ├── app.js             # AppState, Toast, UI helpers, CSV parser
        ├── main.js            # App controller, role switching, routing
        └── modules/
            ├── operator.js    # Operator entry, downtime, unplanned, shift view
            ├── plan.js        # PPC plan upload (CSV + manual), plan view
            ├── dashboard.js   # Supervisor dashboard — cards + table dual view
            ├── reports.js     # 6 report types with CSV export
            ├── pmr.js         # Production Monitoring Report + Excel MHTML export
            └── admin.js       # Admin CRUD, shift slots, DT cats, audit, JSON import
```

---

## Switching Database

Edit `.env`:

```bash
# For PostgreSQL:
DB_ADAPTER=postgres
PG_HOST=localhost
PG_DATABASE=protrack
PG_USER=protrack_user
PG_PASSWORD=secret

# Then install the driver:
npm install pg pg-hstore
```

```bash
# For MS SQL Server:
DB_ADAPTER=mssql
MSSQL_HOST=localhost
MSSQL_DATABASE=protrack
MSSQL_USER=sa
MSSQL_PASSWORD=secret

# Then install the driver:
npm install tedious
```

No code changes needed — the adapter is fully transparent to all business logic.

---

## Adding a New Feature

**New API endpoint:**
1. Add a route function to the relevant file in `backend/routes/`
2. That's it — the router is already mounted in `server.js`

**New DB entity:**
1. Define the model in `backend/models/index.js`
2. Add associations in `defineAssociations()`
3. Export it from `module.exports`
4. Run `npm start` — `sequelize.sync({ alter: true })` adds the table automatically

**New report type:**
1. Add calculation logic to `backend/config/calcEngine.js` (pure function)
2. Add a GET route in `backend/routes/reports.js`
3. Add a button + render function in `frontend/js/modules/reports.js`

**New frontend page:**
1. Add `<section id="my-page" class="page">` in `frontend/index.html`
2. Add `['my-page', '🔧 My Feature']` to the right role in `NAVS` in `main.js`
3. Add `'my-page': () => MyModule.render()` to `PAGE_RENDER_MAP` in `main.js`
4. Create `frontend/js/modules/mymodule.js` and add `<script>` tag to `index.html`

---

## Roles

| Role       | Access                                              |
|------------|-----------------------------------------------------|
| Operator   | Production Entry, Shift View                        |
| PPC        | Plan Upload (CSV + Manual), Plan View               |
| Supervisor | Dashboard, Reports Centre, PMR                      |
| Admin      | Master Data, Shift Slots, DT Categories, Audit, Import |

---

## Calculation Formulas

All math lives in `backend/config/calcEngine.js` and is shared with the frontend via API responses.

**OEE:**
```
Operating Min  = Worked − Setup − Downtime
Availability   = Operating / Worked
Performance    = min(Ideal / Operating, 1.0)   ← capped to prevent inflation
Quality        = OK Qty / Total Qty
OEE %          = A × P × Q × 100
```

**DLE:**
```
DLE % = [Σ(Pitch × OK × ActDL) ÷ Σ(NetAvail × ActDL)] × 100
```

**RSF:** Hits only when BOTH Qty Adherence AND Sequence Adherence = Y.

---

## Migration from Prototype

Use **Admin → Import JSON** in the browser, or POST to `/api/admin/import-json`:

```json
{
  "master":  { ...MasterData.json contents... },
  "current": { ...CurrentSixMonthDatabase JSON contents... }
}
```

All data is idempotent — re-importing skips existing records.
