'use strict';

/**
 * Manual snapshot helper: `npm run backup`.
 *
 * Opens the same database the server uses (respects CAMPUSDESK_DB) and writes a
 * consistent copy into _backups/ using SQLite's VACUUM INTO. Safe to run while
 * the server is up.
 */

const fs = require('node:fs');
const { DB_PATH, backupDatabase } = require('../server/db');

if (!fs.existsSync(DB_PATH)) {
  console.error(`No database found at ${DB_PATH}. Start the app once, then try again.`);
  process.exitCode = 1;
} else {
  const file = backupDatabase('cli');
  if (!file) {
    console.error('Could not write a snapshot. Check folder permissions and try again.');
    process.exitCode = 1;
  } else {
    console.log(`Snapshot written: ${file}`);
  }
}
