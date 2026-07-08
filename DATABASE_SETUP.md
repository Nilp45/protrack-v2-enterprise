# ProTrack — Connecting to a Client's SQL Database

ProTrack works with four databases, chosen by one line in the `.env`
file: SQLite (testing/small installs, zero setup), PostgreSQL,
Microsoft SQL Server, and MySQL/MariaDB. No code changes are ever
needed to switch — only `.env` values and one driver install. This
guide is written so you can do the connection at a client site with
their IT person beside you.

## Step 1 — Ask the client's IT for five things

Whatever database they run, you need exactly five values from them:
the server address (hostname or IP), the port (their default is fine),
a database name (ask them to create an EMPTY database called
`protrack`), a username, and that user's password. One requirement to
state clearly: **the user must have permission to create tables inside
that database** — ProTrack creates its own tables automatically on
first start. Also ask them to allow the ProTrack server to reach the
database port through any firewall between the two machines.

## Step 2 — Set the .env and install the driver

On the machine running ProTrack, open `.env`, comment out or ignore the
SQLite lines, and fill the block for their database:

For **Microsoft SQL Server** (most common answer to "we have SQL"):

```
DB_ADAPTER=mssql
MSSQL_HOST=192.168.1.50
MSSQL_PORT=1433
MSSQL_DATABASE=protrack
MSSQL_USER=protrack_user
MSSQL_PASSWORD=their_password
```
then run once:  `npm install tedious`

For **PostgreSQL**:

```
DB_ADAPTER=postgres
PG_HOST=192.168.1.50
PG_PORT=5432
PG_DATABASE=protrack
PG_USER=protrack_user
PG_PASSWORD=their_password
```
then run once:  `npm install pg pg-hstore`

For **MySQL / MariaDB**:

```
DB_ADAPTER=mysql
MYSQL_HOST=192.168.1.50
MYSQL_PORT=3306
MYSQL_DATABASE=protrack
MYSQL_USER=protrack_user
MYSQL_PASSWORD=their_password
```
then run once:  `npm install mysql2`

## Step 3 — Start and verify

Set `ADMIN_BOOTSTRAP_PASSWORD` in `.env` (fresh database = fresh users
table, so the first admin is created on this boot), start ProTrack, and
watch the terminal: `✅ Database synced [mssql]` (or postgres/mysql)
means connected — all tables were created in their database
automatically. Sign in, activate the license, and confirm with their
IT that they can see the new tables on their side. From then on,
backups are their DBA's normal database backup routine, which is
usually exactly why the client wanted their own SQL server.

## If it doesn't connect — the three usual causes

A connection error at startup is almost always one of these, in order:
a **firewall** blocking the port between the ProTrack machine and the
database server (their IT opens it); **wrong credentials or missing
permissions** — have IT test the same username/password from their own
SQL tool, and confirm CREATE TABLE rights; or, on MS SQL specifically,
**TCP/IP disabled or an encryption mismatch** — SQL Server sometimes
ships with TCP/IP off (enabled in SQL Server Configuration Manager),
and ProTrack is preset to accept the self-signed certificates most
on-premise SQL Servers use, so certificates rarely need touching.

## Two things to decide BEFORE go-live

Data does not move between databases automatically. If the client
tests on SQLite and then switches to their SQL server, the SQL side
starts empty — master data (lines, products, shifts) can be carried
across with the Admin panel's Export/Import JSON, but production
history starts fresh. So agree the final database on day one and do
the whole setup there. Second, keep SQLite for your own demos and
development — it stays the zero-setup default and nothing about it
changes when clients run real SQL servers.
