'use strict';

const { loadConfig, validateRuntimeConfig } = require('./config');
const { createLogger } = require('./utils/logger');
const { openDatabase } = require('./database/connection');
const { migrate } = require('./database/migrator');
const { createRepositories } = require('./database/repositories');
const { createTelegramAdapter } = require('./core/client');
const { createEventHandler } = require('./core/eventHandler');
const { runPendingBroadcasts } = require('./services/broadcastService');

async function main() {
  const config = loadConfig();
  validateRuntimeConfig(config);
  const logger = createLogger(config.logLevel);
  const db = openDatabase(config.dbPath);
  const migration = migrate(db, { backupDir: config.backupDir, dbPath: config.dbPath });
  if (migration.applied.length) logger.info(`Applied migrations: ${migration.applied.join(', ')}`);
  if (migration.backupPath) logger.info(`Pre-migration backup: ${migration.backupPath}`);

  const repos = createRepositories(db);
  const telegram = await createTelegramAdapter({ config, logger });
  let broadcastBusy = false;
  const tickBroadcast = () => {
    if (broadcastBusy) return;
    broadcastBusy = true;
    runPendingBroadcasts({
      repos, telegram, logger,
      delayMs: config.broadcast.delayMs,
      maxPerTick: config.broadcast.maxPerTick
    }).catch((error) => logger.error(`Broadcast worker failed: ${error.message}`)).finally(() => { broadcastBusy = false; });
  };

  const eventHandler = createEventHandler({ db, repos, telegram, config, logger, onBroadcastTick: tickBroadcast });
  telegram.onNewMessage((event) => {
    eventHandler.handle(event).catch((error) => logger.error(`Event handling failed: ${error.stack || error.message}`));
  });

  await telegram.start();
  tickBroadcast();
  const timer = setInterval(tickBroadcast, Math.max(5000, config.broadcast.delayMs * 5));
  timer.unref();

  const shutdown = async (signal) => {
    logger.info(`${signal} received. Shutting down.`);
    clearInterval(timer);
    await telegram.stop();
    db.close();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  logger.info('Userbot started.');
}

main().catch((error) => {
  console.error(`Fatal: ${error.stack || error.message}`);
  process.exitCode = 1;
});
