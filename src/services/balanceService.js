'use strict';

const { parseAmountToMinor, formatMinor } = require('../utils/money');
const { displayName } = require('../utils/formatter');
const { ensureUser } = require('./bettingService');

function userName(ctx, userId) {
  const user = ctx.repos.users.get(userId);
  return displayName({ id: userId, alias: ctx.repos.aliases.get(ctx.chatId, userId)?.alias, first_name: user?.first_name, username: user?.username });
}

function adjustLw(ctx, { userId, amountRaw, type, sign = 1, userInfo = {} }) {
  ensureUser(ctx, userId, userInfo);
  const amount = parseAmountToMinor(amountRaw, 1) * sign;
  if (!amount) throw new Error('Jumlah harus lebih dari nol.');
  ctx.repos.db.transaction(() => {
    const before = ctx.repos.balances.ensure(ctx.chatId, userId);
    const after = ctx.repos.balances.update(ctx.chatId, userId, { lw_balance: before.lw_balance + amount });
    ctx.repos.transactions.add({
      groupId: ctx.chatId, userId, type, amount,
      balanceAfter: after.lw_balance, refType: 'telegram_command', refId: ctx.messageId || null
    });
    ctx.repos.audit(ctx.chatId, ctx.senderId, `balance.${type}`, `${userId}:${amount}`);
  })();
  const player = ctx.repos.balances.get(ctx.chatId, userId);
  return `💰 Saldo LW ${userName(ctx, userId)}: ${formatMinor(player.lw_balance)}`;
}

function markLunas(ctx, { userId, userInfo = {} }) {
  ensureUser(ctx, userId, userInfo);
  let balanceAfter = 0;
  ctx.repos.db.transaction(() => {
    const before = ctx.repos.balances.ensure(ctx.chatId, userId);
    const amount = -before.lw_balance;
    const after = ctx.repos.balances.update(ctx.chatId, userId, { lw_balance: 0 });
    balanceAfter = after.lw_balance;
    ctx.repos.transactions.add({
      groupId: ctx.chatId, userId, type: 'lunas', amount,
      balanceAfter, refType: 'telegram_command', refId: ctx.messageId || null
    });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'balance.lunas', String(userId));
  })();
  return `✅ ${userName(ctx, userId)} ditandai lunas. Saldo LW: ${formatMinor(balanceAfter)}`;
}

function listNegativePin(ctx) {
  const rows = ctx.repos.balances.list(ctx.chatId).filter((row) => row.pin_balance < 0);
  if (!rows.length) return '💸 Tidak ada saldo pin negatif.';
  return [
    '💸 SALDO PIN NEGATIF',
    ...rows.map((row) => `${displayName(row)}: ${formatMinor(row.pin_balance)}`)
  ].join('\n');
}

module.exports = { adjustLw, markLunas, listNegativePin };
