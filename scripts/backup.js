'use strict';

const { loadConfig } = require('../src/config');
const { openDatabase, backupDatabase } = require('../src/database/connection');

const config = loadConfig();
const db = openDatabase(config.dbPath);
try {
  console.log(backupDatabase(db, config.backupDir));
} finally {
  db.close();
}
