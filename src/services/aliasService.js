'use strict';

const { formatAliasList, formatContactList, mentionHtml, displayName } = require('../utils/formatter');
const { ensureUser, getOpenRound } = require('./bettingService');

function resolveUser(ctx, nameOrId) {
  if (nameOrId == null && ctx.reply && ctx.reply.senderId) return ctx.reply.senderId;
  if (nameOrId != null && /^\d+$/.test(String(nameOrId))) return Number(nameOrId);
  const found = ctx.repos.aliases.findUserByName(ctx.chatId, nameOrId);
  if (!found) throw new Error(`Pengguna tidak ditemukan: ${nameOrId}`);
  return found;
}

function saveAlias(ctx, { userId, alias, userInfo = {} }) {
  const name = String(alias || '').trim();
  if (!name) throw new Error('Format: .sv NAMA (balas ke pengguna)');
  ensureUser(ctx, userId, userInfo);
  const saved = ctx.repos.aliases.set(ctx.chatId, userId, name);
  ctx.repos.contacts.upsert(ctx.chatId, userId, {
    firstName: userInfo.firstName, lastName: userInfo.lastName, username: userInfo.username, source: 'alias'
  });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.save', `${userId}:${name}`);
  return `✅ Alias disimpan: ${saved.alias} (ID: ${userId})`;
}

function saveAll(ctx) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  const userIds = new Set(ctx.repos.entries.list(round.id).map((entry) => entry.user_id));
  let saved = 0;
  ctx.repos.db.transaction(() => {
    for (const userId of userIds) {
      const user = ctx.repos.users.get(userId);
      if (!user) continue;
      const alias = ctx.repos.aliases.get(ctx.chatId, userId)?.alias || user.first_name || `Pengguna ${userId}`;
      ctx.repos.aliases.set(ctx.chatId, userId, alias);
      saved += 1;
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.save_all', String(saved));
  })();
  return `💾 ${saved} alias disimpan.`;
}

function removeAll(ctx) {
  const changes = ctx.repos.aliases.deleteAll(ctx.chatId, false);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.remove_all', String(changes));
  return `🗑️ ${changes} alias dihapus.`;
}

function removeOne(ctx, nameOrId) {
  const userId = resolveUser(ctx, nameOrId);
  const changes = ctx.repos.aliases.delete(ctx.chatId, userId);
  if (!changes) throw new Error(`Pengguna ${userId} tidak memiliki alias.`);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.remove', String(userId));
  return `🗑️ Alias untuk pengguna ${userId} dihapus.`;
}

function deleteAllExceptOwn(ctx) {
  const changes = ctx.repos.aliases.deleteAll(ctx.chatId, true);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.remove_all_except_own', String(changes));
  return `🗑️ ${changes} alias dihapus (alias OWN dipertahankan).`;
}

async function syncAliases(ctx) {
  let contacts = 0;
  const changed = ctx.repos.aliases.normalize(ctx.chatId);
  if (ctx.telegram && typeof ctx.telegram.syncContact === 'function') {
    for (const row of ctx.repos.aliases.list(ctx.chatId)) {
      try {
        await ctx.telegram.syncContact(row.user_id, row.alias);
        contacts += 1;
      } catch (error) {
        ctx.logger.warn(`Contact sync failed for ${row.user_id}: ${error.message}`);
      }
    }
  }
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'alias.sync', `${changed}/${contacts}`);
  return `🔄 ${changed} alias dinormalisasi. Kontak Telegram disinkronkan: ${contacts}.`;
}

function listAliases(ctx) {
  return formatAliasList(ctx.repos.aliases.list(ctx.chatId));
}

function contactList(ctx, name) {
  return formatContactList(ctx.repos.contacts.list(ctx.chatId, name));
}

function addOwn(ctx, { userId, userInfo = {}, note = null }) {
  ensureUser(ctx, userId, userInfo);
  ctx.repos.own.add(ctx.chatId, userId, note);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'own.add', String(userId));
  return `✅ Akun OWN disimpan: ${userId}`;
}

function removeOwn(ctx, userId) {
  const changes = ctx.repos.own.remove(ctx.chatId, userId);
  if (!changes) throw new Error(`Pengguna ${userId} bukan akun OWN.`);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'own.remove', String(userId));
  return `🗑️ Status OWN dihapus: ${userId}`;
}

function removeAllOwn(ctx) {
  const changes = ctx.repos.own.removeAll(ctx.chatId);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'own.remove_all', String(changes));
  return `🗑️ ${changes} akun OWN dihapus.`;
}

function tagLinked(ctx) {
  const own = ctx.repos.own.list(ctx.chatId);
  if (!own.length) throw new Error('Belum ada akun OWN tersimpan.');
  return { text: ['🏷️ TAG AKUN OWN', ...own.map((row) => mentionHtml(row))].join('\n'), parseMode: 'html' };
}

function tagPlayers(ctx) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  const ids = [...new Set(ctx.repos.entries.list(round.id).map((entry) => entry.user_id))];
  if (!ids.length) throw new Error('Tidak ada pemain di daftar saat ini.');
  const lines = ids.map((id) => {
    const user = ctx.repos.users.get(id);
    const alias = ctx.repos.aliases.get(ctx.chatId, id)?.alias;
    return mentionHtml({ id, alias, first_name: user?.first_name, username: user?.username });
  });
  return { text: ['🏷️ TAG PEMAIN', ...lines].join('\n'), parseMode: 'html' };
}

module.exports = {
  resolveUser, saveAlias, saveAll, removeAll, removeOne, deleteAllExceptOwn,
  syncAliases, listAliases, contactList, addOwn, removeOwn, removeAllOwn, tagLinked, tagPlayers
};
