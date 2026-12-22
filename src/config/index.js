'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function loadDotEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
    return;
  }
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trim().startsWith('#')) continue;
    const key = match[1];
    let value = match[2].replace(/^['"]|['"]$/g, '');
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

function parseIds(value) {
  return String(value || '')
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isSafeInteger(id) && id !== 0);
}

function intFromEnv(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function loadConfig() {
  const dbPath = path.resolve(ROOT, process.env.USERBOT_DB_PATH || 'data/userbot.db');
  const backupDir = path.resolve(ROOT, process.env.USERBOT_BACKUP_DIR || 'data/backups');
  return {
    root: ROOT,
    dbPath,
    backupDir,
    telegram: {
      apiId: intFromEnv('TG_API_ID', 0),
      apiHash: process.env.TG_API_HASH || '',
      session: process.env.TG_SESSION || ''
    },
    ownerIds: parseIds(process.env.TG_OWNER_ID || process.env.OWNER_ID || process.env.TG_OWNER_IDS || process.env.OWNER_IDS),
    broadcast: {
      delayMs: Math.max(100, intFromEnv('BROADCAST_DELAY_MS', 2000)),
      maxPerTick: Math.max(1, intFromEnv('BROADCAST_MAX_PER_TICK', 20))
    },
    logLevel: process.env.LOG_LEVEL || 'info'
  };
}

function validateRuntimeConfig(config) {
  const missing = [];
  if (!config.telegram.apiId) missing.push('TG_API_ID');
  if (!config.telegram.apiHash) missing.push('TG_API_HASH');
  if (!config.telegram.session) missing.push('TG_SESSION (run npm run login)');
  if (!config.ownerIds.length) missing.push('TG_OWNER_ID');
  if (missing.length) throw new Error('Konfigurasi wajib belum diisi: ' + missing.join(', '));
}

module.exports = { ROOT, loadConfig, validateRuntimeConfig };
