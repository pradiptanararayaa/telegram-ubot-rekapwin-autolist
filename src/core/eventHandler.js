'use strict';

const { parseMessage } = require('./commandParser');
const permissions = require('./permissions');
const { BY_NAME } = require('../commands');
const recapCommands = require('../commands/recap');
const bettingService = require('../services/bettingService');
const rollService = require('../services/rollService');

function toIntId(value) {
  if (value == null) return null;
  if (typeof value === 'object' && 'value' in value) value = value.value;
  if (typeof value === 'bigint') value = Number(value);
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : null;
}

function normalizeEvent(raw) {
  const message = raw.message || raw;
  const chatId = toIntId(raw.chatId ?? message.chatId ?? message.peerId);
  const senderId = toIntId(message.senderId ?? message.fromId ?? raw.senderId);
  const messageId = toIntId(message.id ?? raw.messageId);
  const mediaDocument = message.media && message.media.document ? message.media.document : null;
  const sticker = mediaDocument ? {
    id: mediaDocument.id.toString(),
    accessHash: mediaDocument.accessHash ? mediaDocument.accessHash.toString() : null,
    fileReference: mediaDocument.fileReference ? Buffer.from(mediaDocument.fileReference).toString('base64') : null
  } : null;
  const dice = message.media && message.media.dice ? message.media.dice : null;
  return {
    chatId,
    senderId,
    messageId,
    text: String(message.message ?? raw.text ?? ''),
    sticker,
    diceValue: dice && Number.isFinite(dice.value) ? dice.value : null,
    autoRoll: Boolean(dice && Number.isFinite(dice.value)),
    chatTitle: raw.chatTitle ?? null,
    chatType: raw.chatType ?? 'group',
    firstName: raw.firstName ?? null,
    lastName: raw.lastName ?? null,
    username: raw.username ?? null,
    reply: null,
    raw
  };
}

async function readReply(event, telegram, depth = 0) {
  if (event.raw && event.raw.reply) return event.raw.reply;
  if (event.raw && event.raw.replied) return event.raw.replied;
  const message = event.raw && event.raw.message ? event.raw.message : event.raw;
  if (!message || !message.replyTo) return null;
  if (!telegram || typeof telegram.getReplyMessage !== 'function') return null;
  const replied = await telegram.getReplyMessage(message);
  if (!replied) return null;
  const sender = replied.sender || replied.from || null;
  const nested = depth < 3 ? await readReply({ raw: { message: replied } }, telegram, depth + 1) : null;
  const ownText = String(replied.message ?? '');
  return {
    messageId: toIntId(replied.id),
    senderId: toIntId(replied.senderId ?? replied.fromId ?? (sender && sender.id)),
    text: [ownText, nested && nested.text].filter(Boolean).join('\n'),
    firstName: sender && sender.firstName ? sender.firstName : null,
    lastName: sender && sender.lastName ? sender.lastName : null,
    username: sender && sender.username ? sender.username : null,
    sticker: replied.media && replied.media.document ? {
      id: replied.media.document.id.toString(),
      accessHash: replied.media.document.accessHash ? replied.media.document.accessHash.toString() : null,
      fileReference: replied.media.document.fileReference ? Buffer.from(replied.media.document.fileReference).toString('base64') : null
    } : null,
    diceValue: replied.media && replied.media.dice ? Number(replied.media.dice.value) : null
  };
}

function createEventHandler({ db, repos, telegram, config, logger, onBroadcastTick = null }) {
  let queue = Promise.resolve();

  async function sendResult(ctx, result) {
    if (!result) return;
    const payload = typeof result === 'string' ? { text: result } : result;
    if (!payload || !payload.text) return;
    if (!telegram || typeof telegram.sendMessage !== 'function') {
      logger.debug('No Telegram adapter; reply suppressed', payload.text.slice(0, 120));
      return;
    }
    let messageId = null;
    if (payload.pin && telegram.getPinnedMessageId) {
      const pinnedMsg = await telegram.getPinnedMessageId(ctx.chatId);
      if (pinnedMsg) {
        try {
          await telegram.editMessage(ctx.chatId, pinnedMsg, payload.text, {
            parseMode: payload.parseMode || undefined
          });
          messageId = pinnedMsg;
        } catch (error) {
          logger.warn(`Edit pinned message failed: ${error.message}`);
        }
      }
    }
    if (!messageId) {
      const sent = await telegram.sendMessage(ctx.chatId, payload.text, {
        parseMode: payload.parseMode || undefined,
        replyToMessageId: ctx.messageId
      });
      messageId = sent && (sent.id ?? sent.message_id);
      if (payload.pin && telegram.pinMessage && messageId) {
        try {
          await telegram.pinMessage(ctx.chatId, messageId);
        } catch (error) {
          logger.warn(`Pin failed: ${error.message}`);
        }
      }
    }
  }

  function denyMessage(ctx, result) {
    if (result.reason === 'GROUP_NOT_AUTHORIZED') return null;
    return { text: '❌ Kamu tidak memiliki akses untuk perintah ini.' };
  }

  async function handle(rawEvent) {
    const run = async () => {
      const event = normalizeEvent(rawEvent);
      if (!event.chatId || !event.senderId || !event.messageId) return;
      if (!repos.processed.mark(event.chatId, event.messageId)) return;

      event.reply = await readReply(event, telegram);
      event.telegram = telegram;
      event.repos = repos;
      event.config = config;
      event.logger = logger;
      event.db = db;
      event.groups = { ensureGroup: () => repos.groups.ensureGroup({ chatId: event.chatId, title: event.chatTitle, type: event.chatType }) };
      event.groups.ensureGroup();
      repos.users.upsert({
        id: event.senderId, username: event.username, firstName: event.firstName, lastName: event.lastName
      });
      if (event.reply && event.reply.senderId) {
        repos.users.upsert({
          id: event.reply.senderId,
          username: event.reply.username,
          firstName: event.reply.firstName,
          lastName: event.reply.lastName
        });
      }

      const parsed = parseMessage({ text: event.text, reply: event.reply });
      event.parsed = parsed;

      if (Number.isInteger(event.diceValue) && event.diceValue >= 1 && event.diceValue <= 6) {
        const group = repos.groups.getGroup(event.chatId);
        const settings = group && group.authorized ? repos.settings.get(event.chatId) : null;
        if (settings && settings.bot_enabled) {
          try {
            rollService.maybeCreateRollRequest(event);
          } catch (error) {
            logger.warn(`Roll request record failed: ${error.message}`);
          }
        }
      }

      if (parsed.type === 'command') {
        event.commandName = parsed.name;
        const group = repos.groups.getGroup(event.chatId);
        const role = permissions.roleFor(event, repos);
        if ((!group || !group.authorized) && (!permissions.BOOTSTRAP.has(parsed.name) || !['owner', 'admin'].includes(role))) return;
      let command = BY_NAME.get(parsed.name);
      if (parsed.prefix === '/' && ['tambah', 'kurangi'].includes(parsed.name)) {
        command = { ...command, handler: recapCommands[parsed.name] };
      }
      if (!command) {
        if (group && group.authorized) {
          await sendResult(event, { text: `❌ Perintah tidak dikenal: ${parsed.name}` });
        }
        return;
      }
        const minRole = permissions.minRoleFor(parsed.name);
        const decision = permissions.check(event, { minRole, allowBootstrap: true });
        if (!decision.allowed) {
          await sendResult(event, denyMessage(event, decision));
          return;
        }
        try {
          const result = await command.handler(event);
          await sendResult(event, result);
        } catch (error) {
          logger.warn(`Command ${parsed.name} failed: ${error.message}`);
          await sendResult(event, { text: `⚠️ Gagal: ${error.message}` });
        }
        if (onBroadcastTick) onBroadcastTick();
        return;
      }

      const group = repos.groups.getGroup(event.chatId);
      if (!group || !group.authorized || permissions.roleFor(event, repos) === 'regular') {
        if (permissions.roleFor(event, repos) === 'owner') return;
      }
      if (!group || !group.authorized) return;
      const settings = repos.settings.get(event.chatId);
      if (!settings || !settings.bot_enabled) return;

      if (parsed.type === 'bet') {
        const decision = permissions.check(event, { minRole: 'regular' });
        if (!decision.allowed) return;
        try {
          const result = await bettingService.recordBet(event, {
            userId: event.senderId, side: parsed.side,
            amountRaw: parsed.amountRaw, forcedThousands: parsed.forcedThousands,
            userInfo: { firstName: event.firstName, lastName: event.lastName, username: event.username }
          });
          await sendResult(event, result);
        } catch (error) {
          logger.warn(`Bet failed: ${error.message}`);
          await sendResult(event, { text: `⚠️ Gagal: ${error.message}` });
        }
        return;
      }

      if (parsed.type === 'pinApply') {
        const decision = permissions.check(event, { minRole: 'admin' });
        if (!decision.allowed) return;
        try {
          await sendResult(event, await bettingService.applyPinAll(event, parsed.side));
        } catch (error) {
          await sendResult(event, { text: `⚠️ Gagal: ${error.message}` });
        }
      }
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  }

  return { handle, normalizeEvent };
}

module.exports = { createEventHandler, normalizeEvent, toIntId };
