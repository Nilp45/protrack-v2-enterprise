'use strict';
/**
 * ProTrack Enterprise — Database Configuration
 * ─────────────────────────────────────────────
 * Supported adapters: sqlite | postgres | mssql | mysql
 * Set DB_ADAPTER in your .env file.
 *
 * SQLite mode automatically uses the native sqlite3 driver if available
 * (installed on Windows/Mac via npm install), and falls back to the
 * pure-JS sql.js driver if native binaries are not present.
 *
 * To switch to PostgreSQL:
 *   1. Set DB_ADAPTER=postgres and PG_* vars in .env
 *   2. npm install pg pg-hstore
 *
 * To switch to MS SQL Server:
 *   1. Set DB_ADAPTER=mssql and MSSQL_* vars in .env
 *   2. npm install tedious
 *
 * To switch to MySQL / MariaDB:
 *   1. Set DB_ADAPTER=mysql and MYSQL_* vars in .env
 *   2. npm install mysql2
 */
const { Sequelize } = require('sequelize');
const path = require('path');

const adapter = (process.env.DB_ADAPTER || 'sqlite').toLowerCase();
let sequelize;

if (adapter === 'sqlite') {
  const dbPath = process.env.SQLITE_PATH
    ? path.resolve(process.env.SQLITE_PATH)
    : path.resolve(__dirname, '../../protrack_enterprise.db');

  // Auto-detect: prefer native sqlite3 (fast, available after npm install on Windows/Mac/Linux
  // with build tools). Falls back to sql.js (pure JS, always works, no build needed).
  let useNative = false;
  try {
    require('sqlite3');
    useNative = true;
  } catch (_) {
    // Native not available — use sql.js shim
  }

  if (useNative) {
    // Native sqlite3 path — standard Sequelize sqlite dialect
    sequelize = new Sequelize({
      dialect:  'sqlite',
      storage:  dbPath,
      logging:  false,
      define:   { underscored: false, timestamps: false },
      pool:     { max: 1, min: 0, acquire: 30000, idle: 10000 },
    });
    console.log('[DB] Using native sqlite3 driver');
  } else {
    // sql.js (pure WebAssembly) fallback — no native build required
    const SqlJsDialect = require('../lib/sqljsDialect');
    sequelize = new Sequelize({
      dialect:       'sqlite',
      dialectModule: SqlJsDialect,
      storage:       dbPath,
      logging:       false,
      define:        { underscored: false, timestamps: false },
      pool:          { max: 1, min: 0, acquire: 60000, idle: 10000 },
    });
    console.log('[DB] Using sql.js (pure-JS) driver');
  }

  sequelize.__dbPath    = dbPath;
  sequelize.__useNative = useNative;

} else if (adapter === 'postgres') {
  sequelize = new Sequelize({
    dialect: 'postgres',
    host: process.env.PG_HOST || 'localhost',
    port: parseInt(process.env.PG_PORT || '5432', 10),
    database: process.env.PG_DATABASE || 'protrack',
    username: process.env.PG_USER || 'protrack_user',
    password: process.env.PG_PASSWORD || '',

    dialectOptions: {
      ssl: {
        require: true,
        rejectUnauthorized: false
      }
    },

    logging: false,
    define: {
      underscored: false,
      timestamps: false
    },

    pool: {
      max: 10,
      min: 2,
      acquire: 30000,
      idle: 10000
    }
  });

} else if (adapter === 'mssql') {
  sequelize = new Sequelize({
    dialect:  'mssql',
    host:     process.env.MSSQL_HOST     || 'localhost',
    port:     parseInt(process.env.MSSQL_PORT || '1433', 10),
    database: process.env.MSSQL_DATABASE || 'protrack',
    username: process.env.MSSQL_USER     || 'protrack_user',
    password: process.env.MSSQL_PASSWORD || '',
    logging:  false,
    define:   { underscored: false, timestamps: false },
    dialectOptions: { options: { encrypt: true, trustServerCertificate: true } },
    pool:     { max: 10, min: 2, acquire: 30000, idle: 10000 },
  });

} else if (adapter === 'mysql') {
  sequelize = new Sequelize({
    dialect:  'mysql',
    host:     process.env.MYSQL_HOST     || 'localhost',
    port:     parseInt(process.env.MYSQL_PORT || '3306', 10),
    database: process.env.MYSQL_DATABASE || 'protrack',
    username: process.env.MYSQL_USER     || 'protrack_user',
    password: process.env.MYSQL_PASSWORD || '',
    logging:  false,
    define:   { underscored: false, timestamps: false },
    pool:     { max: 10, min: 2, acquire: 30000, idle: 10000 },
  });

} else {
  throw new Error(`[DB] Unsupported DB_ADAPTER: "${adapter}". Use sqlite | postgres | mssql | mysql`);
}

module.exports = { sequelize, adapter };
