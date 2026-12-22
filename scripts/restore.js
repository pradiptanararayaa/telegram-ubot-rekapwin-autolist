'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { openDatabase, backupDatabase } = require('../src/database/connection');

const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/restore.js <backup.db>');
  process.exit(1);
}
const backupPath = path.resolve(source);
if (!fs.existsSync(backupPath)) {
  console.error(`Backup not found: ${backupPath}`);
  process.exit(1);
}
const config = loadConfig();
const live = openDatabase(config.dbPath);
let safetyBackup = null;
try {
  if (fs.existsSync(config.dbPath)) safetyBackup = backupDatabase(live, config.backupDir);
} finally {
  live.close();
}
for (const suffix of ['', '-wal', '-shm']) {
  const file = config.dbPath + suffix;
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
fs.copyFileSync(backupPath, config.dbPath);
console.log(`Restored ${backupPath} to ${config.dbPath}`);
if (safetyBackup) console.log(`Previous database backed up to ${safetyBackup}`);
