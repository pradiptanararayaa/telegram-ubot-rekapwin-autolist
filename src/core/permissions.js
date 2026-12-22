'use strict';

const ROLE_RANK = { regular: 0, user: 1, admin: 2, owner: 3 };

const OWNER_ONLY = new Set(['addakses', 'delakses', 'bc', 'addbl', 'delbl', 'resetlw']);
const BOOTSTRAP = new Set(['addakses', 'delakses', 'on']);
const READ_COMMANDS = new Set(['status', 'ping', 'id', 'tutor', 'list', 'rk', 'wd', 'svlist', 'kontaklist', 'tagu', 'tags', 'hasilfee']);

function overrides() {
  try {
    const raw = process.env.PERMISSION_MATRIX_JSON;
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function roleFor(ctx, repos) {
  const { chatId, senderId, config } = ctx;
  if (config.ownerIds.includes(senderId)) return 'owner';
  const permission = repos.permissions.get(chatId, senderId);
  return permission ? permission.role : 'regular';
}

function check(ctx, { minRole = 'admin', allowBootstrap = false } = {}) {
  const role = roleFor(ctx, ctx.repos);
  if (ctx.config.ownerIds.includes(ctx.senderId)) return { allowed: true, role };
  const group = ctx.repos.groups.getGroup(ctx.chatId);
  if ((!group || !group.authorized) && !(allowBootstrap && BOOTSTRAP.has(ctx.commandName))) {
    return { allowed: false, role, reason: 'GROUP_NOT_AUTHORIZED' };
  }
  if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
    return { allowed: false, role, reason: 'INSUFFICIENT_ROLE' };
  }
  return { allowed: true, role };
}

function minRoleFor(commandName) {
  const override = overrides()[commandName];
  if (override && ROLE_RANK[override] !== undefined) return override;
  if (OWNER_ONLY.has(commandName)) return 'owner';
  if (READ_COMMANDS.has(commandName)) return 'user';
  return 'admin';
}

function isLocked(ctx) {
  const { chatId, senderId, repos } = ctx;
  const settings = repos.settings.get(chatId);
  if (!settings || !settings.lock_enabled) return false;
  return repos.locks.isLocked(chatId, senderId);
}

module.exports = { ROLE_RANK, roleFor, check, minRoleFor, isLocked, BOOTSTRAP };
