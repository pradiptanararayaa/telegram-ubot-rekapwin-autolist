'use strict';

const access = require('../services/accessService');
const { requireReply } = require('../utils/validators');

function targetUser(ctx, arg) {
  if (arg && /^\d+$/.test(arg)) return Number(arg);
  const reply = requireReply(ctx);
  if (!reply.senderId) throw new Error('Pesan yang dibalas tidak memiliki pengirim yang dikenali.');
  return reply.senderId;
}

function addakses(ctx) {
  const arg = ctx.parsed.args[0];
  return access.addGroupAccess(ctx, arg && /^-?\d+$/.test(arg) ? Number(arg) : null);
}

function delakses(ctx) {
  const arg = ctx.parsed.args[0];
  return access.removeGroupAccess(ctx, arg && /^-?\d+$/.test(arg) ? Number(arg) : null);
}

function akses(ctx) {
  const args = ctx.parsed.args.slice();
  let role = 'user';
  const roleIndex = args.findIndex((part) => ['admin', 'user'].includes(part.toLowerCase()));
  if (roleIndex >= 0) role = args.splice(roleIndex, 1)[0].toLowerCase();
  return access.grantUser(ctx, { userId: targetUser(ctx, args[0]), role });
}

function unakses(ctx) {
  return access.revokeUser(ctx, targetUser(ctx, ctx.parsed.args[0]));
}

function lockuser(ctx) {
  return access.lockUser(ctx, targetUser(ctx, ctx.parsed.args[0]));
}

module.exports = {
  addakses, delakses, akses, unakses, lockuser,
  lockuserlist: (ctx) => access.lockList(ctx),
  onlock: (ctx) => access.setLockEnabled(ctx, true),
  offlock: (ctx) => access.setLockEnabled(ctx, false)
};
