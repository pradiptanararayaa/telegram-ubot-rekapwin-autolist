'use strict';

const { loadConfig } = require('../src/config');
const { openDatabase } = require('../src/database/connection');
const { migrate, currentVersion } = require('../src/database/migrator');

const config = loadConfig();
const db = openDatabase(config.dbPath);
try {
  const result = migrate(db, { backupDir: config.backupDir, dbPath: config.dbPath });
  console.log(`Migration complete. Version: ${currentVersion(db)}`);
  console.log(`Applied: ${result.applied.length ? result.applied.join(', ') : 'none (already current)'}`);
  if (result.backupPath) console.log(`Backup: ${result.backupPath}`);
} finally {
  db.close();
}
