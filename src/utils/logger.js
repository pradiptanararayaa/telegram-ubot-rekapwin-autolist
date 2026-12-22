'use strict';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function createLogger(levelName = 'info') {
  const threshold = LEVELS[levelName] || LEVELS.info;
  function log(level, message, meta) {
    if (LEVELS[level] < threshold) return;
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}`;
    if (meta === undefined) console.error(line);
    else console.error(line, meta);
  }
  return {
    debug: (m, meta) => log('debug', m, meta),
    info: (m, meta) => log('info', m, meta),
    warn: (m, meta) => log('warn', m, meta),
    error: (m, meta) => log('error', m, meta)
  };
}

module.exports = { createLogger };
