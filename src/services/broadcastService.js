'use strict';

const { parseUserId } = require('../utils/validators');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function floodWaitSeconds(error) {
  if (!error) return 0;
  if (Number.isFinite(error.seconds)) return Math.max(0, Math.ceil(error.seconds));
  const match = /FLOOD_WAIT[^0-9]*(\d+)/i.exec(String(error.message || error));
  return match ? Number(match[1]) : 0;
}

function eligibleTargets(ctx) {
  return ctx.repos.groups.listAuthorizedGroups()
    .map((group) => group.id)
    .filter((chatId) => chatId !== ctx.chatId && !ctx.repos.broadcast.isBlacklisted(chatId));
}

function enqueueBroadcast(ctx, text, options = {}) {
  if (!text || !String(text).trim()) throw new Error('Teks broadcast wajib diisi.');
  const targets = options.targets || eligibleTargets(ctx);
  if (!targets.length) throw new Error('Tidak ada target broadcast yang memenuhi syarat.');
  const delayMs = options.delayMs || ctx.config.broadcast.delayMs;
  const jobId = ctx.repos.broadcast.createJob({
    groupId: ctx.chatId, text: String(text), parseMode: options.parseMode || null,
    delayMs, createdBy: ctx.senderId, targets
  });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'broadcast.enqueue', `${jobId}:${targets.length}`);
  return { jobId, targets: targets.length, delayMs };
}

function addBlacklist(ctx, rawChatId) {
  const chatId = rawChatId != null ? parseUserId(rawChatId, 'chat') : ctx.chatId;
  ctx.repos.broadcast.addBlacklist(chatId, 'added by ' + ctx.senderId);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'broadcast.blacklist_add', String(chatId));
  return `🚫 Target broadcast diblokir: ${chatId}`;
}

function removeBlacklist(ctx, rawChatId) {
  const chatId = rawChatId != null ? parseUserId(rawChatId, 'chat') : ctx.chatId;
  const changes = ctx.repos.broadcast.removeBlacklist(chatId);
  if (!changes) throw new Error(`Chat ${chatId} tidak ada dalam daftar blokir.`);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'broadcast.blacklist_remove', String(chatId));
  return `✅ Dihapus dari daftar blokir broadcast: ${chatId}`;
}

async function runPendingBroadcasts({ repos, telegram, logger, delayMs = 2000, maxPerTick = 20 }) {
  const job = repos.broadcast.claimJob();
  if (!job) return { processed: false };
  const targets = repos.broadcast.targets(job.id, 'pending');
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let remaining = false;
  for (let index = 0; index < targets.length; index += 1) {
    if (index >= maxPerTick) { remaining = true; break; }
    const target = targets[index];
    if (repos.broadcast.isBlacklisted(target.chat_id)) {
      repos.broadcast.markTarget(target.id, 'skipped', 'blacklisted');
      skipped += 1;
      continue;
    }
    let delivered = false;
    let lastError = null;
    for (let attempt = 0; attempt < 3 && !delivered; attempt += 1) {
      try {
        await telegram.sendMessage(target.chat_id, job.message_text, { parseMode: job.parse_mode || null });
        delivered = true;
      } catch (error) {
        lastError = error;
        const wait = floodWaitSeconds(error);
        if (wait && attempt < 2) await sleep((wait + 1) * 1000);
        else if (!wait) break;
      }
    }
    if (delivered) {
      repos.broadcast.markTarget(target.id, 'sent');
      sent += 1;
    } else {
      repos.broadcast.markTarget(target.id, 'failed', lastError ? String(lastError.message || lastError) : 'unknown error');
      failed += 1;
      logger.warn(`Broadcast job ${job.id} target ${target.chat_id} failed: ${lastError && lastError.message}`);
    }
    if (index < targets.length - 1) await sleep(delayMs);
  }
  if (remaining) {
    repos.db.prepare("UPDATE broadcast_jobs SET status = 'queued', started_at = NULL WHERE id = ?").run(job.id);
  } else {
    repos.broadcast.finishJob(job.id, 'done');
  }
  logger.info(`Broadcast job ${job.id}: sent=${sent} failed=${failed} skipped=${skipped}${remaining ? ' (more pending)' : ''}`);
  return { processed: true, jobId: job.id, sent, failed, skipped, remaining };
}

module.exports = { enqueueBroadcast, addBlacklist, removeBlacklist, runPendingBroadcasts, floodWaitSeconds, eligibleTargets, sleep };
