'use strict';
/**
 * ProTrack Enterprise — Database Initialiser
 * Run: node backend/scripts/initDb.js
 * Optionally: node backend/scripts/initDb.js --seed  (seeds from JSON files)
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const { sequelize } = require('../models');
const path = require('path');

async function init() {
  console.log('⏳  Syncing database schema…');
  await sequelize.sync({ force: false, alter: true });
  console.log('✅  Schema synced.');

  // Seed from JSON files if --seed flag passed
  if (process.argv.includes('--seed')) {
    console.log('⏳  Seeding from JSON files…');
    const fs = require('fs');

    const masterPath  = path.resolve(__dirname, '../../../MasterData.json');
    const currentPath = path.resolve(__dirname, '../../../CurrentSixMonthDatabase_2026_H1.json');

    const master  = fs.existsSync(masterPath)  ? JSON.parse(fs.readFileSync(masterPath,  'utf8')) : null;
    const current = fs.existsSync(currentPath) ? JSON.parse(fs.readFileSync(currentPath, 'utf8')) : null;

    if (!master && !current) {
      console.warn('⚠   No JSON files found next to this repo root. Skipping seed.');
    } else {
      const { default: fetch } = await import('node-fetch').catch(() => ({ default: null }));
      if (!fetch) {
        // Fall back to direct model import
        const { auditLog } = require('../middleware');
        const importFn = require('./importJson');
        await importFn({ master, current });
        console.log('✅  Seeding complete.');
      } else {
        console.log('   Use the /api/admin/import-json endpoint to import JSON data.');
      }
    }
  }

  await sequelize.close();
  console.log('Done.');
}

init().catch(e => { console.error('❌ Init failed:', e); process.exit(1); });
