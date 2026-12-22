'use strict';

const broadcast = require('../services/broadcastService');

function bc(ctx) {
  const text = ctx.parsed.argsText || (ctx.reply && ctx.reply.text) || '';
  const result = broadcast.enqueueBroadcast(ctx, text);
  return `📢 Broadcast masuk antrean: job ${result.jobId} ke ${result.targets} chat (jeda ${result.delayMs}ms).`;
}

module.exports = {
  bc,
  addbl: (ctx) => broadcast.addBlacklist(ctx, ctx.parsed.args[0]),
  delbl: (ctx) => broadcast.removeBlacklist(ctx, ctx.parsed.args[0])
};
