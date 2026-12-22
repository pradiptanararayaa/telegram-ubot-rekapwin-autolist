'use strict';

function requireReply(ctx) {
  if (!ctx.reply || (!ctx.reply.senderId && !ctx.reply.text && !ctx.reply.messageId)) {
    throw new Error('Balas pesan pengguna target terlebih dahulu');
  }
  return ctx.reply;
}

function requireArgs(args, minCount, usage) {
  if (!Array.isArray(args) || args.length < minCount) {
    throw new Error(`Format: ${usage}`);
  }
  return args;
}

function parseUserId(value, label = 'user') {
  const id = Number(String(value == null ? '' : value).replace(/^@/, ''));
  if (!Number.isSafeInteger(id)) throw new Error(`ID ${label} tidak valid: ${value}`);
  return id;
}

function resolveTargetUserId(ctx, arg) {
  if (arg) return parseUserId(arg);
  const reply = requireReply(ctx);
  if (!reply.senderId) throw new Error('Pesan yang dibalas tidak memiliki pengirim yang dikenali');
  return reply.senderId;
}

function parseSide(value) {
  const side = String(value || '').trim().toUpperCase();
  if (!['K', 'B'].includes(side)) throw new Error('Sisi harus K atau B');
  return side;
}

function parseFlag(value) {
  const flag = String(value || '').trim().toLowerCase();
  if (!['on', 'off'].includes(flag)) throw new Error('Flag harus on atau off');
  return flag;
}

module.exports = { requireReply, requireArgs, parseUserId, resolveTargetUserId, parseSide, parseFlag };
