'use strict';

const betting = require('../services/bettingService');
const balance = require('../services/balanceService');
const recap = require('../services/recapService');
const { requireReply, parseSide } = require('../utils/validators');
const { formatMinor, parseBps, percentLabel } = require('../utils/money');

function targetUser(ctx) {
  const reply = requireReply(ctx);
  if (!reply.senderId) throw new Error('Pesan yang dibalas tidak memiliki pengirim yang dikenali.');
  return reply.senderId;
}

function rekapwin(ctx) {
  const reply = requireReply(ctx);
  if (!reply.text) throw new Error('Balas pesan daftar yang berisi jumlah taruhan pemain.');
  const settings = ctx.repos.settings.get(ctx.chatId);
  const { feeBps, winnerSide, score } = recap.parseRekapArgs(ctx.parsed.args, settings.default_fee_bps);
  const result = recap.runRecap(ctx, { winnerSide, score, feeBps, sourceText: reply.text });
  return { text: recap.recapResultText(result), parseMode: 'html', pin: true };
}

function rkpw(ctx) {
  const settings = ctx.repos.settings.get(ctx.chatId);
  const args = ctx.parsed.args || [];
  let winnerSide;
  let score = '2-0';
  let feeBps;
  if (args.length) {
    ({ feeBps, winnerSide, score } = recap.parseRekapArgs(args, settings.default_fee_bps));
  } else {
    const roll = ctx.repos.roll.get(ctx.chatId);
    if (!roll || !roll.last_number) throw new Error('Format: /rkpw FEE K 2-0 — isi sisi pemenang karena belum ada roll terkonfirmasi.');
    winnerSide = roll.last_number <= 3 ? 'K' : 'B';
    feeBps = settings.default_fee_bps;
  }
  const result = recap.runRecap(ctx, { winnerSide, score, feeBps });
  return { text: recap.recapResultText(result), parseMode: 'html', pin: true };
}

function setbrowser(ctx) {
  return recap.setRecapField(ctx, 'browser', ctx.parsed.argsText);
}

function setdevice(ctx) {
  return recap.setRecapField(ctx, 'device', ctx.parsed.argsText);
}

function resetlw(ctx) {
  return recap.resetLw(ctx);
}

function defrkpw(ctx) {
  const raw = ctx.parsed.args[0];
  if (!raw) throw new Error('Format: .defrkpw 5.5');
  const bps = parseBps(raw);
  ctx.repos.groups.updateSettings(ctx.chatId, { default_fee_bps: bps });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'settings.default_fee', String(bps));
  return `✅ Fee rekap default diatur ke ${percentLabel(bps)}%.`;
}

function fee(ctx) {
  const side = parseSide(ctx.parsed.args[0]);
  const result = recap.calculateFee(ctx, side);
  return [
    `💸 FEE ${result.side} (${percentLabel(result.feeBps)}%)`,
    `💰 Bruto: ${formatMinor(result.gross)}`,
    `💸 Fee: ${formatMinor(result.fee)}`,
    `🧮 Bersih: ${formatMinor(result.net)}`
  ].join('\n');
}

function hasilfee(ctx) {
  const round = betting.getOpenRound(ctx, false);
  const total = ctx.repos.fees.sum(ctx.chatId, round ? round.id : null);
  const rows = ctx.repos.fees.list(ctx.chatId, round ? round.id : null);
  const lines = [`🧾 TOTAL FEE${round ? ` - Ronde #${round.round_no}` : ''}`, `💰 Total: ${formatMinor(total)}`];
  for (const row of rows) {
    lines.push(`${row.side} ${percentLabel(row.fee_bps)}%: bruto ${formatMinor(row.gross)} | fee ${formatMinor(row.fee)} | bersih ${formatMinor(row.net)}`);
  }
  return lines.join('\n');
}

function resetfee(ctx) {
  const round = betting.getOpenRound(ctx, false);
  const changes = ctx.repos.fees.reset(ctx.chatId, round ? round.id : null);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'fee.reset', String(changes));
  return `🗑️ ${changes} catatan fee dihapus.`;
}

module.exports = {
  rekapwin,
  tambah: (ctx) => balance.adjustLw(ctx, { userId: targetUser(ctx), amountRaw: ctx.parsed.args[0], type: 'tambah', sign: 1 }),
  kurangi: (ctx) => balance.adjustLw(ctx, { userId: targetUser(ctx), amountRaw: ctx.parsed.args[0], type: 'kurangi', sign: -1 }),
  lunas: (ctx) => balance.markLunas(ctx, { userId: targetUser(ctx) }),
  depo: (ctx) => balance.adjustLw(ctx, { userId: targetUser(ctx), amountRaw: ctx.parsed.args[0], type: 'depo', sign: 1 }),
  wd: (ctx) => balance.listNegativePin(ctx),
  defrkpw,
  rkpw,
  setbrowser,
  setdevice,
  resetlw,
  fee,
  hasilfee,
  resetfee
};
