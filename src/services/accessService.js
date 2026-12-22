'use strict';

const { formatLocked, displayName } = require('../utils/formatter');
const { ensureUser } = require('./bettingService');

function addGroupAccess(ctx, chatId = null) {
  const target = chatId || ctx.chatId;
  ctx.repos.groups.ensureGroup({ chatId: target, title: target === ctx.chatId ? ctx.chatTitle : null, type: 'group' });
  ctx.repos.groups.setGroupAuthorized(target, true);
  ctx.repos.audit(target, ctx.senderId, 'access.group_add', String(target));
  return `✅ Grup diizinkan: ${target}`;
}

function removeGroupAccess(ctx, chatId = null) {
  const target = chatId || ctx.chatId;
  ctx.repos.groups.ensureGroup({ chatId: target, type: 'group' });
  ctx.repos.groups.setGroupAuthorized(target, false);
  ctx.repos.audit(target, ctx.senderId, 'access.group_remove', String(target));
  return `🚫 Izin grup dihapus: ${target}`;
}

function grantUser(ctx, { userId, role = 'user', userInfo = {} }) {
  if (!['admin', 'user'].includes(role)) throw new Error('Peran harus admin atau user.');
  ensureUser(ctx, userId, userInfo);
  ctx.repos.permissions.set(ctx.chatId, userId, role);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'access.user_grant', `${userId}:${role}`);
  return `✅ Pengguna ${userId} diberi akses ${role}.`;
}

function revokeUser(ctx, userId) {
  const changes = ctx.repos.permissions.remove(ctx.chatId, userId);
  if (!changes) throw new Error(`Pengguna ${userId} tidak memiliki akses eksplisit.`);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'access.user_revoke', String(userId));
  return `🚫 Akses pengguna dicabut: ${userId}`;
}

function lockUser(ctx, userId) {
  ctx.repos.groups.ensureGroup({ chatId: ctx.chatId, title: ctx.chatTitle, type: ctx.chatType });
  if (ctx.repos.locks.isLocked(ctx.chatId, userId)) {
    ctx.repos.locks.unlock(ctx.chatId, userId);
    return `🔓 Pengguna dibuka kuncinya: ${userId}`;
  }
  ctx.repos.locks.lock(ctx.chatId, userId);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'access.lock', String(userId));
  return `🔒 Pengguna dikunci: ${userId}`;
}

function lockList(ctx) {
  return formatLocked(ctx.repos.locks.list(ctx.chatId));
}

function setLockEnabled(ctx, enabled) {
  ctx.repos.groups.ensureGroup({ chatId: ctx.chatId, title: ctx.chatTitle, type: ctx.chatType });
  ctx.repos.groups.updateSettings(ctx.chatId, { lock_enabled: enabled ? 1 : 0 });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'access.lock_toggle', String(enabled));
  return `${enabled ? '🔒' : '🔓'} Kunci pemain ${enabled ? 'diaktifkan' : 'dinonaktifkan'}.`;
}

module.exports = { addGroupAccess, removeGroupAccess, grantUser, revokeUser, lockUser, lockList, setLockEnabled };
