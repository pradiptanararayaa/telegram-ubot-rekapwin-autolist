'use strict';

const roll = require('../services/rollService');

module.exports = {
  k: (ctx) => roll.confirmRoll(ctx),
  sets: (ctx) => roll.setSticker(ctx, ctx.parsed.args[0], ctx.reply && ctx.reply.sticker),
  rsets: (ctx) => roll.resetStickers(ctx),
  m1: (ctx) => roll.startM1(ctx),
  angkaulang: (ctx) => roll.repeatNumber(ctx)
};
