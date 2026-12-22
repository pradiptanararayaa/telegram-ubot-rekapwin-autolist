'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { backupDatabase } = require('./connection');

function ensureMigrationTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

function appliedVersions(db) {
  ensureMigrationTable(db);
  return new Set(db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version));
}

function migrate(db, { backupDir, dbPath }) {
  const migrations = require('./migrations').slice().sort((a, b) => a.version - b.version);
  const done = appliedVersions(db);
  const pending = migrations.filter((migration) => !done.has(migration.version));
  let backupPath = null;
  if (pending.length && backupDir && dbPath && fs.existsSync(dbPath)) {
    backupPath = backupDatabase(db, backupDir);
  }
  for (const migration of pending) {
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(migration.version, migration.name);
    });
    apply();
  }
  return { applied: pending.map((migration) => migration.version), backupPath };
}

function currentVersion(db) {
  const done = appliedVersions(db);
  return done.size ? Math.max(...done) : 0;
}

module.exports = { migrate, currentVersion };
