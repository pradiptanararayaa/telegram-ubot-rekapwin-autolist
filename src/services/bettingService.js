'use strict';

const { parseAmountToMinor, formatMinor, formatBet, dropDecimals } = require('../utils/money');
const { formatList, formatStatus, displayName } = require('../utils/formatter');
const { parseListText } = require('../core/commandParser');
const { parseSide, resolveTargetUserId } = require('../utils/validators');

function ensureUser(ctx, id, data = {}) {
  const user = ctx.repos.users.upsert({
    id,
    username: data.username || null,
    firstName: data.firstName || null,
    lastName: data.lastName || null
  });
  return user;
}

function getSettings(ctx) {
  ctx.repos.groups.ensureGroup({ chatId: ctx.chatId, title: ctx.chatTitle, type: ctx.chatType });
  return ctx.repos.settings.get(ctx.chatId);
}

function getOpenRound(ctx, create = false) {
  const settings = getSettings(ctx);
  let round = ctx.repos.rounds.getOpen(ctx.chatId);
  if (!round && create) round = ctx.repos.rounds.create(ctx.chatId, settings.unit_multiplier);
  return round;
}

function playerRows(ctx, roundId) {
  return ctx.repos.db.prepare(`
    SELECT e.user_id, e.side, e.amount, u.id, u.first_name, u.username, u.id AS uid,
      a.alias, COALESCE(pb.p_status, 0) AS p_status,
      CASE WHEN EXISTS (
        SELECT 1 FROM pending_transfers pt
        WHERE pt.group_id = e.group_id AND pt.round_id = e.round_id
          AND pt.user_id = e.user_id AND pt.status = 'pending'
      ) THEN 1 ELSE 0 END AS tf_pending
    FROM betting_entries e
    JOIN users u ON u.id = e.user_id
    LEFT JOIN aliases a ON a.group_id = e.group_id AND a.user_id = e.user_id
    LEFT JOIN player_balances pb ON pb.group_id = e.group_id AND pb.user_id = e.user_id
    WHERE e.round_id = ? ORDER BY e.id
  `).all(roundId);
}

function buildListData(ctx) {
  const round = getOpenRound(ctx, true);
  const settings = getSettings(ctx);
  const totals = { K: 0, B: 0 };
  const map = new Map();
  for (const row of playerRows(ctx, round.id)) {
    if (!map.has(row.user_id)) {
      map.set(row.user_id, {
        id: row.user_id,
        user_id: row.user_id,
        alias: row.alias,
        first_name: row.first_name,
        username: row.username,
        p_status: Boolean(row.p_status),
        tf_pending: Boolean(row.tf_pending),
        K: 0,
        B: 0
      });
    }
    const player = map.get(row.user_id);
    player[row.side] = row.amount;
    totals[row.side] += row.amount;
  }
  const group = ctx.repos.groups.getGroup(ctx.chatId);
  return { group, settings, round, players: [...map.values()], totals, perak: settings.unit_multiplier === 1000 };
}

function snapshot(ctx, action) {
  const round = getOpenRound(ctx, false);
  if (!round) return;
  const entries = ctx.repos.entries.list(round.id).map((entry) => ({
    user_id: entry.user_id, side: entry.side, amount: entry.amount
  }));
  const balances = ctx.repos.db.prepare('SELECT user_id, p_status, pin_balance FROM player_balances WHERE group_id = ?').all(ctx.chatId);
  ctx.repos.snapshots.add(round.id, ctx.chatId, JSON.stringify({
    action, k_closed: round.k_closed, b_closed: round.b_closed, entries, balances
  }));
}

function restoreSnapshot(ctx, payload) {
  const round = getOpenRound(ctx, true);
  const run = ctx.repos.db.transaction(() => {
    ctx.repos.entries.deleteAll(round.id);
    for (const entry of payload.entries || []) {
      ctx.repos.entries.upsert({
        roundId: round.id, groupId: ctx.chatId, userId: entry.user_id, side: entry.side, amount: entry.amount
      });
    }
    ctx.repos.rounds.update(round.id, {
      k_closed: payload.k_closed ? 1 : 0,
      b_closed: payload.b_closed ? 1 : 0
    });
    for (const balance of payload.balances || []) {
      ensureUser(ctx, balance.user_id);
      ctx.repos.balances.update(ctx.chatId, balance.user_id, {
        p_status: balance.p_status ? 1 : 0,
        pin_balance: balance.pin_balance
      });
    }
  });
  run();
}

function assertBetAllowed(ctx, side, targetId) {
  const settings = getSettings(ctx);
  const round = getOpenRound(ctx, false);
  if (!settings.bot_enabled) throw new Error('Bot sedang mati. Aktifkan dengan .on dulu.');
  if (!round) throw new Error('Belum ada ronde aktif. Aktifkan dengan .on dulu.');
  if (side === 'K' && round.k_closed) throw new Error('Sisi K sudah ditutup.');
  if (side === 'B' && round.b_closed) throw new Error('Sisi B sudah ditutup.');
  if (settings.lock_enabled && targetId && ctx.repos.locks.isLocked(ctx.chatId, targetId)) {
    throw new Error('Pemain ini terkunci.');
  }
  return { settings, round };
}

function recordBet(ctx, { userId, side, amountRaw, forcedThousands = false, userInfo = {} }) {
  const parsedSide = parseSide(side);
  const { settings, round } = assertBetAllowed(ctx, parsedSide, userId);
  const amount = parseAmountToMinor(amountRaw, forcedThousands ? 1000 : settings.unit_multiplier);
  if (amount <= 0) throw new Error('Jumlah harus lebih dari nol.');
  ensureUser(ctx, userId, userInfo);
  const run = ctx.repos.db.transaction(() => {
    const entry = ctx.repos.entries.addTo({
      roundId: round.id, groupId: ctx.chatId, userId, side: parsedSide, delta: amount
    });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'bet.record', `${userId} ${parsedSide} ${amount}`);
    return entry;
  });
  const entry = run();
  const saved = ctx.repos.users.get(userId) || {};
  const playerName = displayName({
    id: userId,
    alias: ctx.repos.aliases.get(ctx.chatId, userId)?.alias,
    first_name: saved.first_name || userInfo.firstName,
    username: saved.username || userInfo.username
  });
  return {
    text: `✅ ${playerName} memasang ${parsedSide}${formatBet(entry.amount, settings.unit_multiplier === 1000)}`,
    entry
  };
}

function changeMode(ctx, multiplier) {
  const settings = getSettings(ctx);
  const run = ctx.repos.db.transaction(() => {
    ctx.repos.groups.updateSettings(ctx.chatId, { unit_multiplier: multiplier });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'settings.multiplier', String(multiplier));
  });
  run();
  return `✨ Mode ${multiplier === 1000 ? 'PERAK' : 'NON-PERAK'} aktif (1 = ${multiplier}).`;
}

function closeSide(ctx, side) {
  const round = getOpenRound(ctx, true);
  ctx.repos.db.transaction(() => {
    ctx.repos.rounds.update(round.id, { [side === 'K' ? 'k_closed' : 'b_closed']: 1 });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'round.side_closed', side);
  })();
  return `🔒 Sisi ${side} ditutup.`;
}

function openSides(ctx) {
  const round = getOpenRound(ctx, true);
  ctx.repos.db.transaction(() => {
    ctx.repos.rounds.update(round.id, { k_closed: 0, b_closed: 0 });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'round.sides_open', null);
  })();
  return '🔓 Kedua sisi dibuka.';
}

function onRound(ctx) {
  const settings = getSettings(ctx);
  let round = ctx.repos.rounds.getOpen(ctx.chatId);
  const run = ctx.repos.db.transaction(() => {
    ctx.repos.groups.updateSettings(ctx.chatId, { bot_enabled: 1 });
    ctx.repos.groups.setGroupAuthorized(ctx.chatId, true);
    if (!round) round = ctx.repos.rounds.create(ctx.chatId, settings.unit_multiplier);
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'bot.on', `round ${round.round_no}`);
  });
  run();
  return `✅ Bot aktif. Ronde #${round.round_no}. 🎯`;
}

function offRound(ctx) {
  getSettings(ctx);
  const round = ctx.repos.rounds.getOpen(ctx.chatId);
  ctx.repos.db.transaction(() => {
    ctx.repos.groups.updateSettings(ctx.chatId, { bot_enabled: 0 });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'bot.off', round ? `round ${round.round_no} paused` : null);
  })();
  return '⏸️ Bot dijeda di grup ini.';
}

function stopRound(ctx) {
  const round = getOpenRound(ctx, true);
  ctx.repos.db.transaction(() => {
    ctx.repos.groups.updateSettings(ctx.chatId, { bot_enabled: 0 });
    ctx.repos.rounds.update(round.id, { status: 'stopped', k_closed: 1, b_closed: 1 });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'bot.stop', `round ${round.round_no}`);
  })();
  return `🛑 Bot berhenti. Ronde #${round.round_no} ditutup.`;
}

function resetRound(ctx) {
  const round = getOpenRound(ctx, true);
  snapshot(ctx, 'reset');
  ctx.repos.db.transaction(() => {
    ctx.repos.entries.deleteAll(round.id);
    ctx.repos.rounds.update(round.id, { k_closed: 0, b_closed: 0 });
    ctx.repos.db.prepare("UPDATE pending_transfers SET status = 'cancelled', resolved_at = datetime('now') WHERE round_id = ? AND status = 'pending'").run(round.id);
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'round.reset', String(round.id));
  })();
  return `♻️ Daftar di-reset. Ronde #${round.round_no} siap. Gunakan .undo untuk mengembalikan.`;
}

function undo(ctx) {
  const round = ctx.repos.rounds.getOpen(ctx.chatId);
  if (!round) throw new Error('Tidak ada ronde aktif untuk di-undo.');
  const payload = ctx.repos.snapshots.pop(ctx.chatId, round.id);
  if (!payload) throw new Error('Tidak ada status daftar sebelumnya untuk dikembalikan.');
  restoreSnapshot(ctx, payload);
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'round.undo', payload.action || null);
  return `↩️ Status daftar sebelumnya dikembalikan (${payload.action || 'edit'}).`;
}

function removePlayer(ctx, nameOrId) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  const userId = ctx.repos.aliases.findUserByName(ctx.chatId, nameOrId);
  if (!userId) throw new Error(`Pemain tidak ditemukan: ${nameOrId}`);
  snapshot(ctx, 'remove');
  const removed = ctx.repos.db.transaction(() => {
    const changes = ctx.repos.entries.deleteForUser(round.id, userId);
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'player.remove', `${userId}:${changes}`);
    return changes;
  })();
  if (!removed) throw new Error(`Pemain ini belum memiliki taruhan di ronde #${round.round_no}: ${nameOrId}`);
  return `🗑️ ${nameOrId} dihapus dari daftar.`;
}

function moveEntries(ctx, userId, { persistSnapshot = true } = {}) {
  const { round } = assertBetAllowed(ctx, 'K', userId);
  const rows = ctx.repos.entries.listForUser(round.id, userId);
  if (!rows.length) throw new Error('Pemain ini tidak memiliki taruhan untuk dipindah.');
  if (persistSnapshot) snapshot(ctx, 'move');
  const run = ctx.repos.db.transaction(() => {
    for (const row of rows) {
      const opposite = row.side === 'K' ? 'B' : 'K';
      if (opposite === 'K' && round.k_closed) throw new Error('Sisi K sudah ditutup.');
      if (opposite === 'B' && round.b_closed) throw new Error('Sisi B sudah ditutup.');
      ctx.repos.entries.deleteForUser(round.id, userId);
      for (const original of rows) {
        ctx.repos.entries.upsert({
          roundId: round.id, groupId: ctx.chatId, userId,
          side: original.side === 'K' ? 'B' : 'K', amount: original.amount
        });
      }
      break;
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'player.move', String(userId));
  });
  run();
}

function movePlayer(ctx, { userId, userInfo = {} }) {
  ensureUser(ctx, userId, userInfo);
  moveEntries(ctx, userId);
  return '🔀 Pemain dipindahkan ke sisi sebaliknya.';
}

function adjustPlayer(ctx, { userId, amountRaw, direction, userInfo = {} }) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  ensureUser(ctx, userId, userInfo);
  const settings = getSettings(ctx);
  const delta = parseAmountToMinor(amountRaw, settings.unit_multiplier) * (direction === 'decrease' ? -1 : 1);
  const rows = ctx.repos.entries.listForUser(round.id, userId);
  if (!rows.length) throw new Error('Pemain ini tidak memiliki taruhan untuk disesuaikan.');
  if (rows.length > 1) throw new Error('Pemain memiliki taruhan K dan B sekaligus; tidak bisa menentukan sisi yang disesuaikan.');
  snapshot(ctx, 'adjust');
  const run = ctx.repos.db.transaction(() => {
    ctx.repos.entries.addTo({ roundId: round.id, groupId: ctx.chatId, userId, side: rows[0].side, delta });
    ctx.repos.audit(ctx.chatId, ctx.senderId, `player.${direction}`, `${userId}:${delta}`);
  });
  run();
  return `✏️ Pemain ${direction === 'increase' ? 'ditambah' : 'dikurangi'} sebesar ${formatMinor(Math.abs(delta))}.`;
}

function stripDecimals(ctx) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  snapshot(ctx, 'strip-decimals');
  const changed = ctx.repos.db.transaction(() => {
    let count = 0;
    for (const entry of ctx.repos.entries.list(round.id)) {
      const next = dropDecimals(entry.amount);
      if (next !== entry.amount) {
        ctx.repos.entries.upsert({ roundId: round.id, groupId: ctx.chatId, userId: entry.user_id, side: entry.side, amount: next });
        count += 1;
      }
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'entries.strip_decimals', String(count));
    return count;
  })();
  return `🧹 Bagian desimal dihapus dari ${changed} taruhan.`;
}

function applyPinAll(ctx, side) {
  const { round } = assertBetAllowed(ctx, side, null);
  const eligible = ctx.repos.balances.list(ctx.chatId).filter((player) => player.p_status && player.pin_balance > 0);
  if (!eligible.length) throw new Error('Tidak ada pemain P yang memenuhi syarat dengan saldo pin positif.');
  snapshot(ctx, `pin-apply-${side}`);
  const applied = ctx.repos.db.transaction(() => {
    let count = 0;
    for (const player of eligible) {
      if (ctx.repos.locks.isLocked(ctx.chatId, player.user_id)) continue;
      ctx.repos.entries.upsert({
        roundId: round.id, groupId: ctx.chatId, userId: player.user_id, side,
        amount: player.pin_balance
      });
      count += 1;
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'pin.apply_all', `${side}:${count}`);
    return count;
  })();
  return `📌 Saldo pin ${side} diterapkan ke ${applied} pemain.`;
}

function setP(ctx, { userId, userInfo = {} }) {
  ensureUser(ctx, userId, userInfo);
  ctx.repos.balances.update(ctx.chatId, userId, { p_status: 1 });
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'player.p_set', String(userId));
  return `🏷️ Status P ditetapkan untuk pemain ${userId}.`;
}

function syncP(ctx, pinnedText) {
  const settings = getSettings(ctx);
  let rows = [];
  if (pinnedText) {
    rows = parseListText(pinnedText, settings.unit_multiplier, parseAmountToMinor);
  }
  const run = ctx.repos.db.transaction(() => {
    let updated = 0;
    if (rows.length) {
      for (const row of rows) {
        const userId = ctx.repos.aliases.findUserByName(ctx.chatId, row.name);
        if (!userId) continue;
        const amount = row.K + row.B;
        ctx.repos.balances.update(ctx.chatId, userId, { pin_balance: amount, p_status: amount > 0 ? 1 : 0 });
        updated += 1;
      }
    } else {
      for (const player of ctx.repos.balances.list(ctx.chatId)) {
        ctx.repos.balances.update(ctx.chatId, player.user_id, { p_status: player.pin_balance > 0 ? 1 : 0 });
      }
      updated = ctx.repos.balances.list(ctx.chatId).length;
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'pin.sync', `${updated}${pinnedText ? ' from pinned' : ' from stored balances'}`);
    return updated;
  });
  return `🔄 Status P disinkronkan untuk ${run()} pemain.`;
}

function createPendingTransfer(ctx, userId, userInfo = {}) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  ensureUser(ctx, userId, userInfo);
  const rows = ctx.repos.entries.listForUser(round.id, userId);
  if (!rows.length) throw new Error('Pemain ini tidak memiliki taruhan untuk ditransfer.');
  const existing = ctx.repos.transfers.listPendingForUser(ctx.chatId, userId);
  if (existing.length) throw new Error('Pemain sudah memiliki transfer tertunda. Gunakan .c atau .cr dulu.');
  const pending = ctx.repos.db.transaction(() => {
    const ids = [];
    for (const row of rows) {
      const id = ctx.repos.transfers.create({
        groupId: ctx.chatId, roundId: round.id, userId,
        fromSide: row.side, toSide: row.side === 'K' ? 'B' : 'K', amount: row.amount
      });
      ids.push(id);
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'transfer.pending', `${userId}:${ids.join(',')}`);
    return ids;
  })();
  return pending;
}

async function sendTf(ctx, { userId = null, userInfo = {} }) {
  const settings = getSettings(ctx);
  if (!settings.bot_enabled) throw new Error('Bot sedang mati. Aktifkan dengan .on dulu.');
  const targets = userId
    ? [userId]
    : ctx.repos.balances.list(ctx.chatId).filter((row) => row.lw_balance < 0).map((row) => row.user_id);
  if (!targets.length) throw new Error('Tidak ada pemain yang ditunjuk ditemukan.');
  const created = [];
  const failed = [];
  for (const target of targets) {
    ensureUser(ctx, target, target === userId ? userInfo : {});
    try {
      created.push(...createPendingTransfer(ctx, target, target === userId ? userInfo : {}));
    } catch (error) {
      failed.push(`${target}: ${error.message}`);
    }
    if (ctx.telegram && typeof ctx.telegram.sendMessage === 'function') {
      try {
        await ctx.telegram.sendMessage(target, 'tf bang', { parseMode: null });
      } catch (error) {
        failed.push(`${target}: ${error.message}`);
      }
    }
  }
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'tf.sent', targets.join(','));
  const failureText = failed.length ? `\nGagal: ${failed.join('; ')}` : '';
  return `📤 "tf bang" dikirim ke ${targets.length} pemain. Transfer tertunda: ${created.length}.${failureText}`;
}

function transferStatus(ctx) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  const rows = ctx.repos.transfers.summary(ctx.chatId, round.id);
  if (!rows.length) return `📋 Ronde #${round.round_no}: belum ada data transfer. Jalankan .tf dulu.`;
  const label = (userId) => {
    const alias = ctx.repos.aliases.get(ctx.chatId, userId);
    const user = ctx.repos.users.get(userId);
    return (alias && alias.alias) || (user && user.first_name) || `Pengguna ${userId}`;
  };
  const confirmed = rows.filter((row) => row.status === 'confirmed');
  const pending = rows.filter((row) => row.status === 'pending');
  const lines = [`📋 STATUS TRANSFER — Ronde #${round.round_no}`];
  lines.push('', '✅ SUDAH TF:');
  if (confirmed.length) {
    for (const row of confirmed) lines.push(`- ${label(row.user_id)}: ${formatMinor(row.total)}`);
  } else {
    lines.push('- Belum ada');
  }
  lines.push('', '⏳ BELUM TF:');
  if (pending.length) {
    for (const row of pending) lines.push(`- ${label(row.user_id)}: ${formatMinor(row.total)}`);
  } else {
    lines.push('- Tidak ada');
  }
  return lines.join('\n');
}

function confirmTransfers(ctx, userId = null) {
  const pending = userId
    ? ctx.repos.transfers.listPendingForUser(ctx.chatId, userId)
    : ctx.repos.transfers.listPending(ctx.chatId);
  if (pending.length) {
    const run = ctx.repos.db.transaction(() => {
      for (const transfer of pending) {
        const row = ctx.repos.entries.get(transfer.round_id, transfer.user_id, transfer.from_side);
        if (row) {
          ctx.repos.entries.deleteForUser(transfer.round_id, transfer.user_id);
          const current = ctx.repos.entries.get(transfer.round_id, transfer.user_id, transfer.to_side);
          ctx.repos.entries.upsert({
            roundId: transfer.round_id, groupId: ctx.chatId, userId: transfer.user_id,
            side: transfer.to_side, amount: (current ? current.amount : 0) + row.amount
          });
        }
        ctx.repos.transfers.resolve(transfer.id, 'confirmed');
      }
      ctx.repos.audit(ctx.chatId, ctx.senderId, 'transfer.confirm', `${pending.length}`);
    });
    run();
    return `✅ ${pending.length} transfer tertunda dikonfirmasi.`;
  }
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif.');
  const entries = ctx.repos.entries.list(round.id).filter((row) => !userId || row.user_id === userId);
  if (!entries.length) throw new Error('Tidak ada taruhan untuk dikonfirmasi.');
  const confirmed = new Set(
    ctx.repos.transfers.summary(ctx.chatId, round.id)
      .filter((row) => row.status === 'confirmed')
      .map((row) => row.user_id)
  );
  let count = 0;
  const run = ctx.repos.db.transaction(() => {
    for (const entry of entries) {
      if (confirmed.has(entry.user_id)) continue;
      const id = ctx.repos.transfers.create({
        groupId: ctx.chatId, roundId: round.id, userId: entry.user_id,
        fromSide: entry.side, toSide: entry.side === 'K' ? 'B' : 'K', amount: entry.amount
      });
      ctx.repos.transfers.resolve(id, 'confirmed');
      confirmed.add(entry.user_id);
      count += 1;
    }
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'transfer.confirm_direct', `${count}`);
  });
  run();
  return `✅ ${count} transfer dikonfirmasi.`;
}

function clearTransfers(ctx, userId = null) {
  const pending = userId
    ? ctx.repos.transfers.listPendingForUser(ctx.chatId, userId)
    : ctx.repos.transfers.listPending(ctx.chatId);
  if (!pending.length) throw new Error('Tidak ada transfer tertunda untuk dihapus.');
  const run = ctx.repos.db.transaction(() => {
    for (const transfer of pending) ctx.repos.transfers.resolve(transfer.id, 'cancelled');
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'transfer.clear', `${pending.length}`);
  });
  run();
  return `🗑️ ${pending.length} transfer tertunda dihapus.`;
}

function checkClone(ctx, repliedUser) {
  if (!repliedUser || !repliedUser.senderId) throw new Error('Balas pesan pengguna yang dicurigai kloning.');
  const userId = repliedUser.senderId;
  const user = ctx.repos.users.get(userId);
  const name = (user && (user.first_name || user.username)) || '';
  const own = ctx.repos.own.list(ctx.chatId).filter((row) => {
    const candidate = (row.alias || row.first_name || row.username || '').toLowerCase();
    return name && candidate && (name.toLowerCase() === candidate || name.toLowerCase().includes(candidate));
  });
  const aliases = ctx.repos.aliases.list(ctx.chatId).filter((row) => row.user_id !== userId && name && (row.alias || '').toLowerCase() === name.toLowerCase());
  const lines = [
    `🔍 CEK KLONING - ID ${userId}`,
    `Profil: ${displayName({ id: userId, first_name: user?.first_name, username: user?.username }) || '-'}`,
    `Akun OWN yang cocok: ${own.length}`,
    ...own.map((row) => `  OWN ${displayName(row)} (ID: ${row.user_id})`),
    `Alias yang cocok pada pengguna lain: ${aliases.length}`,
    ...aliases.map((row) => `  ${row.alias} (ID: ${row.user_id})`)
  ];
  ctx.repos.audit(ctx.chatId, ctx.senderId, 'clone.check', String(userId));
  return lines.join('\n');
}

function getStatus(ctx) {
  ctx.repos.groups.ensureGroup({ chatId: ctx.chatId, title: ctx.chatTitle, type: ctx.chatType });
  const settings = getSettings(ctx);
  const round = ctx.repos.rounds.getOpen(ctx.chatId);
  const totals = { K: 0, B: 0 };
  if (round) {
    for (const entry of ctx.repos.entries.list(round.id)) totals[entry.side] += entry.amount;
  }
  return formatStatus({ group: ctx.repos.groups.getGroup(ctx.chatId), settings, round, totals });
}

function getListText(ctx) {
  return formatList(buildListData(ctx));
}

function totalsText(totals) {
  return [
    `💰 Total K: ${formatMinor(totals.K)}`,
    `💰 Total B: ${formatMinor(totals.B)}`,
    `📏 Selisih: ${formatMinor(Math.abs(totals.K - totals.B))}`
  ].join('\n');
}

function getTotals(ctx) {
  const settings = getSettings(ctx);
  const repliedText = ctx.reply && ctx.reply.text ? String(ctx.reply.text).trim() : '';
  if (repliedText) {
    const players = parseListText(repliedText, settings.unit_multiplier, parseAmountToMinor);
    if (!players.length) throw new Error('Tidak ditemukan pemain K/B pada daftar yang dibalas.');
    const totals = { K: 0, B: 0 };
    for (const player of players) {
      totals.K += player.K;
      totals.B += player.B;
    }
    return totalsText(totals);
  }
  const data = buildListData(ctx);
  return totalsText(data.totals);
}

module.exports = {
  getSettings, getOpenRound, buildListData, ensureUser, snapshot,
  recordBet, onRound, offRound, stopRound, changeMode, closeSide, openSides,
  resetRound, undo, removePlayer, movePlayer, adjustPlayer, stripDecimals,
  applyPinAll, setP, syncP, sendTf, transferStatus, confirmTransfers, clearTransfers, checkClone,
  getStatus, getListText, getTotals
};
