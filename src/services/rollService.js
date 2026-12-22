'use strict';

const { getOpenRound, getSettings } = require('./bettingService');
const { requireReply } = require('../utils/validators');

function parseSticker(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && parsed.id ? parsed : null;
  } catch (_) {
    return null;
  }
}

function setSticker(ctx, slot, sticker) {
  const normalized = String(slot || '').toLowerCase();
  if (!['m1', 'm2', 'm3'].includes(normalized)) throw new Error('Format: .sets m1|m2|m3 (balas ke stiker)');
  const reply = requireReply(ctx);
  const data = parseSticker(sticker || reply.sticker);
  if (!data) throw new Error('Balas pesan berisi stiker untuk mengatur ' + normalized + '.');
  getSettings(ctx);
  ctx.repos.roll.update(ctx.chatId, { [normalized]: JSON.stringify(data) });
  ctx.repos.audit(ctx.chatId, ctx.senderId, `roll.set_${normalized}`, data.id);
  return `✅ Stiker ${normalized.toUpperCase()} sudah diatur.`;
}

function resetStickers(ctx) {
  getSettings(ctx);
  ctx.repos.roll.update(ctx.chatId, { m1: null, m2: null, m3: null, state: 'idle' });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'roll.reset_settings', null);
  return '♻️ Pengaturan stiker M1/M2/M3 di-reset.';
}

async function startM1(ctx) {
  getSettings(ctx);
  const settings = ctx.repos.roll.get(ctx.chatId);
  if (!settings.m1) throw new Error('Stiker M1 belum diatur. Gunakan .sets m1 (balas ke stiker).');
  ctx.repos.roll.update(ctx.chatId, { state: 'm1', last_file_id: settings.m1 });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'roll.m1', null);
  if (ctx.telegram && typeof ctx.telegram.sendSticker === 'function') {
    await ctx.telegram.sendSticker(ctx.chatId, settings.m1);
  }
  return '🎲 M1 dimulai.';
}

function maybeCreateRollRequest(ctx) {
  if (!ctx.autoRoll) return null;
  const number = ctx.diceValue >= 1 && ctx.diceValue <= 6 ? ctx.diceValue : null;
  if (!number) return null;
  const round = getOpenRound(ctx, false);
  const existing = ctx.repos.db.prepare(
    "SELECT * FROM roll_requests WHERE group_id = ? AND source_message_id = ? AND status = 'pending'"
  ).get(ctx.chatId, ctx.messageId);
  if (existing) return existing;
  return ctx.repos.roll.addRequest({
    groupId: ctx.chatId,
    roundId: round ? round.id : null,
    requesterUserId: ctx.senderId,
    sourceMessageId: ctx.messageId,
    number
  });
}

function resolveRollRequest(ctx) {
  const reply = requireReply(ctx);
  const byMessage = ctx.repos.db.prepare(
    "SELECT * FROM roll_requests WHERE group_id = ? AND source_message_id = ? ORDER BY id DESC LIMIT 1"
  ).get(ctx.chatId, reply.messageId);
  if (byMessage) return byMessage;
  let number = null;
  if (Number.isInteger(reply.diceValue) && reply.diceValue >= 1 && reply.diceValue <= 6) {
    number = reply.diceValue;
  } else {
    const match = /(?:^|\s)([1-6])(?:\s|$)/.exec(String(reply.text || ''));
    if (match) number = Number(match[1]);
  }
  if (!number) throw new Error('Permintaan roll yang dibalas tidak memiliki nilai dadu atau angka 1-6.');
  const round = getOpenRound(ctx, false);
  return ctx.repos.roll.addRequest({
    groupId: ctx.chatId, roundId: round ? round.id : null,
    requesterUserId: reply.senderId || null, sourceMessageId: reply.messageId, number
  });
}

function confirmRoll(ctx) {
  const settings = getSettings(ctx);
  if (settings.roll_paused) throw new Error('Pemrosesan roll dijeda. Gunakan .lanjutr dulu.');
  const request = resolveRollRequest(ctx);
  const number = request.number;
  if (!number) throw new Error('Permintaan roll tidak memiliki angka.');
  const winnerSide = number <= 3 ? 'K' : 'B';
  ctx.repos.db.transaction(() => {
    ctx.repos.roll.confirmRequest(request.id, number);
    ctx.repos.roll.update(ctx.chatId, { last_number: number, state: 'confirmed' });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'roll.confirm', `${number}:${winnerSide}`);
  })();
  return `🎲 Roll dikonfirmasi: ${number} (${winnerSide}).`;
}

function pauseRoll(ctx, paused) {
  getSettings(ctx);
  ctx.repos.groups.updateSettings(ctx.chatId, { roll_paused: paused ? 1 : 0 });
  ctx.repos.audit(ctx.chatId, ctx.senderId, paused ? 'roll.pause' : 'roll.resume', null);
  return paused ? '⏸️ Pemrosesan roll dijeda.' : '▶️ Pemrosesan roll dilanjutkan.';
}

async function repeatNumber(ctx) {
  const settings = ctx.repos.roll.get(ctx.chatId);
  if (!settings.last_number) throw new Error('Tidak ada angka roll sebelumnya untuk diulang.');
  const lines = [`🔁 Angka ulang: ${settings.last_number}`];
  if (settings.last_file_id && ctx.telegram && typeof ctx.telegram.sendSticker === 'function') {
    try {
      await ctx.telegram.sendSticker(ctx.chatId, settings.last_file_id);
    } catch (error) {
      lines.push(`Gagal mengirim ulang stiker: ${error.message}`);
    }
  }
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'roll.repeat', String(settings.last_number));
  return lines.join('\n');
}

module.exports = { setSticker, resetStickers, startM1, maybeCreateRollRequest, confirmRoll, pauseRoll, repeatNumber, parseSticker };
