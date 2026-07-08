'use strict';
/**
 * Create the first admin account.
 *   ADMIN_USERNAME=admin ADMIN_PASSWORD='a-strong-password' node backend/scripts/seedAdmin.js
 * Idempotent: exits quietly if an admin already exists.
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { sequelize, User } = require('../models');

(async () => {
  await sequelize.authenticate();
  await sequelize.sync({ alter: false });

  if (await User.count({ where: { role: 'admin' } }) > 0) {
    console.log('Admin already exists — nothing to do.');
    process.exit(0);
  }
  const minLen = parseInt(process.env.PASSWORD_MIN_LENGTH || '10', 10);
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < minLen) {
    console.error(`Set ADMIN_PASSWORD (min ${minLen} chars).`);
    process.exit(1);
  }
  const user = await User.create({
    username: process.env.ADMIN_USERNAME || 'admin',
    fullName: process.env.ADMIN_FULLNAME || 'System Administrator',
    role: 'admin',
    passwordHash: await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS || '12', 10)),
  });
  console.log(`Created admin "${user.username}" (id ${user.id}).`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
