'use strict';
/**
 * ProTrack Enterprise — Database Migration Script
 * Run: node backend/scripts/migrate.js
 * Safe to run multiple times — skips already-applied migrations.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const { sequelize } = require('../models');

async function columnExists(table, column) {
  try {
    const [rows] = await sequelize.query(`PRAGMA table_info(${table})`);
    return rows.some(r => r.name === column);
  } catch(e) { return false; }
}

async function migrate() {
  console.log('⏳  Running migrations…');
  console.log(`    DB: ${process.env.SQLITE_PATH || './protrack_enterprise.db'}`);

  // Check and add nok_remark
  const hasNokRemark = await columnExists('slot_items', 'nok_remark');
  if (!hasNokRemark) {
    try {
      await sequelize.query("ALTER TABLE `slot_items` ADD COLUMN `nok_remark` TEXT NULL;");
      console.log('  ✅  Added nok_remark column to slot_items');
    } catch(e) {
      console.error('  ❌  Failed to add nok_remark:', e.message);
    }
  } else {
    console.log('  ⏭   nok_remark already exists — skipped');
  }

  // Add future migrations here:
  // const hasXyz = await columnExists('table_name', 'column_name');
  // if (!hasXyz) { await sequelize.query("ALTER TABLE ..."); }

  await sequelize.close();
  console.log('✅  Migration complete. Now run: npm start');
}

migrate().catch(e => { console.error('❌ Migration failed:', e.message); process.exit(1); });
