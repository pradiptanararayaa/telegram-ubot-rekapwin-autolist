'use strict';

const alias = require('../services/aliasService');
const { requireReply } = require('../utils/validators');

function replyUser(ctx) {
  const reply = requireReply(ctx);
  if (!reply.senderId) throw new Error('Pesan yang dibalas tidak memiliki pengirim yang dikenali.');
  return reply.senderId;
}

function info(ctx) {
  const user = ctx.repos.users.get(replyUser(ctx)) || {};
  const reply = ctx.reply || {};
  return {
    firstName: user.first_name || reply.firstName || null,
    lastName: user.last_name || reply.lastName || null,
    username: user.username || reply.username || null
  };
}

function sv(ctx) {
  return alias.saveAlias(ctx, { userId: replyUser(ctx), alias: ctx.parsed.argsText, userInfo: info(ctx) });
}

function svall(ctx) { return alias.saveAll(ctx); }
function unsvall(ctx) { return alias.removeAll(ctx); }
function unsv(ctx) { return alias.removeOne(ctx, ctx.parsed.argsText); }
function svlist(ctx) { return alias.listAliases(ctx); }
function svdel(ctx) { return alias.removeOne(ctx, ctx.parsed.argsText); }
function delallsv(ctx) { return alias.deleteAllExceptOwn(ctx); }
function svsync(ctx) { return alias.syncAliases(ctx); }
function kontaklist(ctx) { return alias.contactList(ctx, ctx.parsed.argsText || null); }

function svown(ctx) {
  return alias.addOwn(ctx, { userId: replyUser(ctx), userInfo: info(ctx), note: ctx.parsed.argsText || null });
}

function unsvown(ctx) {
  const target = ctx.parsed.argsText ? Number(ctx.parsed.argsText) : replyUser(ctx);
  return alias.removeOwn(ctx, target);
}

function svdelown(ctx) { return unsvown(ctx); }
function svdelownall(ctx) { return alias.removeAllOwn(ctx); }
function tagu(ctx) { return alias.tagLinked(ctx); }
function tags(ctx) { return alias.tagPlayers(ctx); }

module.exports = {
  sv, svall, unsvall, unsv, svlist, svdel, delsv: svdel, delallsv, svsync, kontaklist,
  svown, unsvown, svdelown, svdelownall, tagu, tags
};
