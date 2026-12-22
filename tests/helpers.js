'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/database/connection');
const { migrate } = require('../src/database/migrator');
const { createRepositories } = require('../src/database/repositories');
const { createEventHandler } = require('../src/core/eventHandler');

function tempDir(prefix = 'ubot-test-') {
  const root = process.env.UBOT_TEST_TMP || path.join(os.tmpdir(), 'ubot-tests');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, prefix));
}

function fakeTelegram() {
  const sent = [];
  const stickers = [];
  const dm = [];
  const pins = [];
  return {
    sent, stickers, dm, pins,
    async sendMessage(chatId, text, options = {}) { sent.push({ chatId, text, options }); return { id: sent.length }; },
    async editMessage(chatId, messageId, text, options = {}) { sent.push({ chatId, text, options, editOf: messageId }); return { id: messageId }; },
    async sendSticker(chatId, sticker) { stickers.push({ chatId, sticker }); return { id: stickers.length }; },
    async pinMessage(chatId, messageId) { pins.push({ chatId, messageId }); return true; },
    async getPinnedMessageId(chatId) { return pins.find(p => p.chatId === chatId)?.messageId || null; },
    async getPinnedText() { return pins.length > 0 ? 'pinned' : null; },
    async ping() { return 7; },
    async syncContact() { return true; },
    async getReplyMessage() { return null; }
  };
}

function setup(options = {}) {
  const dir = tempDir();
  const dbPath = path.join(dir, 'userbot.db');
  const db = openDatabase(dbPath);
  migrate(db, { backupDir: path.join(dir, 'backups'), dbPath });
  const repos = createRepositories(db);
  const telegram = options.telegram || fakeTelegram();
  const config = { ownerIds: options.ownerIds || [999], broadcast: { delayMs: 0, maxPerTick: 100 } };
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const handler = createEventHandler({ db, repos, telegram, config, logger });
  let messageId = 100;
  async function send({ chatId = -1001, senderId = 999, text = '', reply = null, diceValue = null, sticker = null, firstName = 'Owner', username = null }) {
    messageId += 1;
    const raw = { chatId, senderId, messageId, text, reply, diceValue, sticker, chatTitle: `Group ${chatId}`, firstName, username };
    await handler.handle(raw);
    return messageId;
  }
  function lastText() {
    return telegram.sent.length ? telegram.sent[telegram.sent.length - 1].text : null;
  }
  return { dir, dbPath, db, repos, telegram, handler, send, lastText, config };
}

module.exports = { tempDir, fakeTelegram, setup };
