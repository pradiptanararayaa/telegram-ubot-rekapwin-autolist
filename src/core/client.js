'use strict';

const { createLogger } = require('../utils/logger');

function parseSticker(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

async function createTelegramAdapter({ config, logger = createLogger('info') }) {
  let TelegramClient;
  let StringSession;
  let Api;
  let NewMessage;
  try {
    ({ TelegramClient, Api } = require('telegram'));
    ({ StringSession } = require('telegram/sessions'));
    ({ NewMessage } = require('telegram/events'));
  } catch (error) {
    throw new Error('Dependensi GramJS tidak ditemukan. Jalankan npm install. ' + error.message);
  }

  const session = new StringSession(config.telegram.session || '');
  const client = new TelegramClient(session, Number(config.telegram.apiId), config.telegram.apiHash, {
    connectionRetries: 5,
    retryDelay: 1000
  });

  const pinnedMessageIds = new Map();

  async function start() {
    await client.connect();
    const authorized = await client.isUserAuthorized();
    if (!authorized) throw new Error('Sesi Telegram belum terotorisasi. Jalankan npm run login dulu.');
    const me = await client.getMe();
    logger.info(`Telegram connected as ${me && me.id}`);
    return me;
  }

  async function stop() {
    try {
      await client.disconnect();
    } catch (error) {
      logger.warn(`Telegram disconnect failed: ${error.message}`);
    }
  }

  async function sendMessage(chatId, text, options = {}) {
    return client.sendMessage(Number(chatId), {
      message: String(text),
      parseMode: options.parseMode || undefined,
      replyTo: options.replyToMessageId ? Number(options.replyToMessageId) : undefined
    });
  }

  async function editMessage(chatId, messageId, text, options = {}) {
    await client.editMessage(Number(chatId), {
      message: Number(messageId),
      text: String(text),
      parseMode: options.parseMode || undefined
    });
  }

  async function sendSticker(chatId, raw) {
    const sticker = parseSticker(raw);
    if (!sticker || !sticker.id) throw new Error('Stiker belum diatur.');
    if (!sticker.accessHash || !sticker.fileReference) {
      throw new Error('Referensi stiker tidak lengkap. Atur ulang dengan .sets.');
    }
    const document = new Api.InputDocument({
      id: BigInt(sticker.id),
      accessHash: BigInt(sticker.accessHash),
      fileReference: Buffer.from(sticker.fileReference, 'base64')
    });
    return client.sendFile(Number(chatId), { file: document });
  }

  async function getReplyMessage(message) {
    if (!message || typeof message.getReplyMessage !== 'function') return null;
    return message.getReplyMessage();
  }

  async function getPinnedText(chatId) {
    const messages = await client.getMessages(Number(chatId), {
      filter: new Api.InputMessagesFilterPinned(),
      limit: 1
    });
    return messages && messages[0] ? String(messages[0].message || '') : null;
  }

  async function pinMessage(chatId, messageId) {
    await client.invoke(new Api.messages.UpdatePinnedMessage({
      peer: Number(chatId),
      id: Number(messageId),
      silent: true
    }));
    pinnedMessageIds.set(Number(chatId), Number(messageId));
  }

  async function getPinnedMessageId(chatId) {
    try {
      const messages = await client.getMessages(Number(chatId), {
        filter: new Api.InputMessagesFilterPinned(),
        limit: 1
      });
      if (messages && messages[0] && messages[0].id) {
        const msgId = Number(messages[0].id);
        pinnedMessageIds.set(Number(chatId), msgId);
        return msgId;
      }
    } catch (error) {
      logger.warn(`Get pinned message ID failed: ${error.message}`);
    }
    return pinnedMessageIds.get(Number(chatId)) || null;
  }

  async function getUserInfo(userId) {
    return client.getEntity(Number(userId));
  }

  async function syncContact(userId, alias) {
    const entity = await client.getInputEntity(Number(userId));
    await client.invoke(new Api.contacts.AddContact({
      id: entity,
      firstName: String(alias || ''),
      lastName: '',
      phone: '',
      addPhoneOnly: false
    }));
  }

  async function getParticipants(chatId) {
    return client.getParticipants(Number(chatId), {});
  }

  async function ping() {
    const started = Date.now();
    await client.getMe();
    return Date.now() - started;
  }

  function onNewMessage(handler) {
    client.addEventHandler((event) => handler(event), new NewMessage({}));
  }

  return {
    client, start, stop, onNewMessage, sendMessage, editMessage, sendSticker,
    getReplyMessage, getPinnedText, pinMessage, getPinnedMessageId, getUserInfo, syncContact, getParticipants, ping
  };
}

module.exports = { createTelegramAdapter };
