'use strict';

const betting = require('../services/bettingService');
const roll = require('../services/rollService');
const { requireReply, resolveTargetUserId } = require('../utils/validators');

function targetFromReply(ctx) {
  const reply = requireReply(ctx);
  if (!reply.senderId) throw new Error('Pesan yang dibalas tidak memiliki pengirim yang dikenali.');
  return reply.senderId;
}

async function sk(ctx) {
  return betting.recordBet(ctx, { userId: targetFromReply(ctx), side: 'K', amountRaw: ctx.parsed.args[0] });
}

async function sb(ctx) {
  return betting.recordBet(ctx, { userId: targetFromReply(ctx), side: 'B', amountRaw: ctx.parsed.args[0] });
}

function removePlayer(ctx) {
  const name = ctx.parsed.argsText || ctx.parsed.args[0];
  if (!name) throw new Error('Format: .h NAMA');
  return betting.removePlayer(ctx, name);
}

function pindah(ctx) {
  return betting.movePlayer(ctx, { userId: targetFromReply(ctx) });
}

function adjust(ctx, direction) {
  return betting.adjustPlayer(ctx, { userId: targetFromReply(ctx), amountRaw: ctx.parsed.args[0], direction });
}

function confirmTransfer(ctx) {
  return betting.confirmTransfers(ctx, ctx.reply && ctx.reply.senderId ? ctx.reply.senderId : null);
}

function clearTransfers(ctx) {
  return betting.clearTransfers(ctx, ctx.reply && ctx.reply.senderId ? ctx.reply.senderId : null);
}

async function addp(ctx) {
  const name = ctx.parsed.argsText;
  if (name) {
    const userId = ctx.repos.aliases.findUserByName(ctx.chatId, name);
    if (!userId) throw new Error(`Pemain tidak dikenal: ${name}`);
    return betting.setP(ctx, { userId });
  }
  let pinnedText = null;
  if (ctx.telegram && typeof ctx.telegram.getPinnedText === 'function') {
    try {
      pinnedText = await ctx.telegram.getPinnedText(ctx.chatId);
    } catch (error) {
      ctx.logger.warn(`Pinned message read failed: ${error.message}`);
    }
  }
  return betting.syncP(ctx, pinnedText);
}

function p(ctx) {
  return betting.setP(ctx, { userId: targetFromReply(ctx) });
}

function tflist(ctx) {
  return betting.transferStatus(ctx);
}

function tf(ctx) {
  let userId = null;
  if (ctx.reply && ctx.reply.senderId) userId = ctx.reply.senderId;
  else if (ctx.parsed.args[0]) userId = resolveTargetUserId(ctx, ctx.parsed.args[0]);
  return betting.sendTf(ctx, { userId });
}

function cc(ctx) {
  return betting.checkClone(ctx, ctx.reply);
}

module.exports = {
  list: (ctx) => betting.getListText(ctx),
  rs: (ctx) => betting.resetRound(ctx),
  undo: (ctx) => betting.undo(ctx),
  undors: (ctx) => betting.undo(ctx),
  rk: (ctx) => betting.getTotals(ctx),
  ck: (ctx) => betting.closeSide(ctx, 'K'),
  cb: (ctx) => betting.closeSide(ctx, 'B'),
  ok: (ctx) => betting.openSides(ctx),
  perak: (ctx) => betting.changeMode(ctx, 1000),
  nonperak: (ctx) => betting.changeMode(ctx, 1),
  batalr: (ctx) => roll.pauseRoll(ctx, true),
  lanjutr: (ctx) => roll.pauseRoll(ctx, false),
  sk, sb,
  ball: (ctx) => betting.applyPinAll(ctx, 'B'),
  kall: (ctx) => betting.applyPinAll(ctx, 'K'),
  h: removePlayer,
  pindah,
  tambah: (ctx) => adjust(ctx, 'increase'),
  kurangi: (ctx) => adjust(ctx, 'decrease'),
  c: confirmTransfer,
  cr: clearTransfers,
  ht: (ctx) => betting.stripDecimals(ctx),
  p,
  addp,
  tf,
  tflist,
  cc
};
