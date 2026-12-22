'use strict';

const { parseFlag } = require('../utils/validators');
const betting = require('../services/bettingService');

async function ping(ctx) {
  const started = Date.now();
  if (ctx.telegram && typeof ctx.telegram.ping === 'function') {
    const measured = await ctx.telegram.ping();
    if (Number.isFinite(measured)) return `🏓 Pong: ${measured} ms`;
  }
  return `🏓 Pong: ${Date.now() - started} ms`;
}

function id(ctx) {
  const lines = [`🆔 ID Chat: ${ctx.chatId}`, `👤 ID Kamu: ${ctx.senderId}`];
  if (ctx.reply && ctx.reply.senderId) lines.push(`↩️ ID pengguna yang dibalas: ${ctx.reply.senderId}`);
  if (ctx.reply && ctx.reply.messageId) lines.push(`💬 ID pesan yang dibalas: ${ctx.reply.messageId}`);
  return lines.join('\n');
}

function autors(ctx) {
  const flag = parseFlag(ctx.parsed.args[0]);
  ctx.repos.groups.updateSettings(ctx.chatId, { autors: flag === 'on' ? 1 : 0 });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'settings.autors', flag);
  return `${flag === 'on' ? '✅' : '🚫'} Reset pin otomatis ${flag === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`;
}

function tutor(ctx) {
  const { COMMANDS } = require('./index');
  const lines = ['📚 DOKUMENTASI PERINTAH UBOT'];
  for (const entry of COMMANDS) {
    lines.push('');
    lines.push(`${entry.name} - ${entry.description}`);
    if (entry.input) lines.push(`  Format: ${entry.input}`);
    if (entry.permission) lines.push(`  Izin: ${entry.permission}`);
  }
  return lines.join('\n');
}

module.exports = {
  on: (ctx) => betting.onRound(ctx),
  off: (ctx) => betting.offRound(ctx),
  stop: (ctx) => betting.stopRound(ctx),
  status: (ctx) => betting.getStatus(ctx),
  autors,
  ping,
  id,
  tutor
};
