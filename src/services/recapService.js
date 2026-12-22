'use strict';

const { parseAmountToMinor, parseBps, applyBps, formatMinor, percentLabel } = require('../utils/money');
const { formatRekapWin, mentionHtml } = require('../utils/formatter');
const { parseSide } = require('../utils/validators');
const { ensureUser, getOpenRound } = require('./bettingService');
const { parseListText } = require('../core/commandParser');

function winnerMultiplier(score) {
  if (score === '2-0') return { numerator: 2, denominator: 1 };
  if (score === '2-1') return { numerator: 3, denominator: 2 };
  const m = score.match(/^(\d+)-(\d+)$/);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    if (a > 0 && b > 0) return { numerator: 2, denominator: 1 }; // payout tetap x2, skor hanya display
  }
  throw new Error('Skor tidak valid. Gunakan 2-0, 2-1, atau format A-B (contoh: 22-38).');
}

function calculateRecap({ players, winnerSide, score, feeBps }) {
  const { numerator, denominator } = winnerMultiplier(score);
  const byUser = new Map();
  for (const player of players) {
    if (!byUser.has(player.userId)) {
      byUser.set(player.userId, { userId: player.userId, name: player.name, K: 0, B: 0, winAmount: 0, fee: 0, net: 0 });
    }
    const row = byUser.get(player.userId);
    row.K = player.K || 0;
    row.B = player.B || 0;
  }
  for (const row of byUser.values()) {
    const winnerAmount = Math.floor((row[winnerSide] * numerator) / denominator);
    const loserAmount = row[winnerSide === 'K' ? 'B' : 'K'];
    const fee = applyBps(winnerAmount, feeBps);
    row.winAmount = winnerAmount;
    row.fee = fee;
    row.net = winnerAmount - fee - loserAmount;
  }
  const rows = [...byUser.values()];
  const net = rows.reduce((sum, row) => sum + row.net, 0);
  return { winnerSide, score, feeBps, feeLabel: percentLabel(feeBps), rows, net };
}

function recapResultText(result) {
  return formatRekapWin(result);
}

function syntheticUserId(name) {
  let hash = 0;
  const text = String(name).toLowerCase();
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return -1000000000 - (Math.abs(hash) % 900000000);
}

function playersFromRepliedList(ctx, text) {
  const settings = ctx.repos.settings.get(ctx.chatId);
  const parsed = parseListText(text, settings.unit_multiplier, parseAmountToMinor);
  if (!parsed.length) throw new Error('Tidak ada pemain yang bisa dibaca dari daftar balasan.');
  return parsed.map((player) => ({
    name: player.name,
    key: player.name.toLowerCase(),
    K: player.K,
    B: player.B,
    lf: Boolean(player.lf),
    p: Boolean(player.p)
  }));
}

function playersFromEntries(ctx) {
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif. Aktifkan dengan .on dulu.');
  const map = new Map();
  for (const entry of ctx.repos.entries.list(round.id)) {
    const label = ctx.repos.aliases.get(ctx.chatId, entry.user_id)?.alias || ctx.repos.users.get(entry.user_id)?.first_name || `Pengguna ${entry.user_id}`;
    if (!map.has(entry.user_id)) {
      map.set(entry.user_id, { name: label, key: String(label).toLowerCase(), K: 0, B: 0, lf: false, p: false });
    }
    map.get(entry.user_id)[entry.side] = entry.amount;
  }
  return [...map.values()];
}

function adminInfo(ctx) {
  const user = ctx.senderId ? ctx.repos.users.get(ctx.senderId) : null;
  const username = ctx.username || (user && user.username) || null;
  const label = username || ctx.firstName || (user && user.first_name) || String(ctx.senderId || 'admin');
  const key = username ? String(username).toLowerCase() : String(ctx.senderId || 'admin');
  return { key, label };
}

function loadState(ctx, adminKey) {
  const row = ctx.repos.recapStates.get(ctx.chatId, adminKey);
  if (!row) return { browser: null, device: null, gameData: [], saldo: {}, hutang: {} };
  const parse = (value, fallback) => {
    try { return JSON.parse(value || '') ?? fallback; } catch (_) { return fallback; }
  };
  return {
    browser: row.browser,
    device: row.device,
    gameData: parse(row.game_data, []),
    saldo: parse(row.saldo, {}),
    hutang: parse(row.hutang, {})
  };
}

function aliasTagMap(ctx) {
  const map = new Map();
  for (const row of ctx.repos.aliases.list(ctx.chatId)) {
    if (row.alias) map.set(row.alias.toLowerCase(), row);
  }
  return map;
}

function addWin(saldo, hutang, key, amount) {
  if (hutang[key] !== undefined) {
    hutang[key] += amount;
    if (hutang[key] >= 0) {
      saldo[key] = hutang[key];
      delete hutang[key];
    }
  } else {
    saldo[key] = (saldo[key] || 0) + amount;
  }
}

function applyLoss(saldo, hutang, player, amount) {
  const key = player.key;
  if (player.lf) {
    if (saldo[key] !== undefined) {
      saldo[key] -= amount;
      if (saldo[key] < 0) {
        hutang[key] = (hutang[key] || 0) + saldo[key];
        delete saldo[key];
      } else if (saldo[key] === 0) {
        delete saldo[key];
      }
    } else {
      hutang[key] = (hutang[key] || 0) - amount;
    }
    return;
  }
  if (saldo[key] !== undefined) {
    saldo[key] -= amount;
    if (saldo[key] <= 0) delete saldo[key];
  }
}

function runRecap(ctx, { winnerSide, score = '2-0', feeBps, sourceText = null, persist = true }) {
  const settings = ctx.repos.settings.get(ctx.chatId);
  const effectiveFeeBps = feeBps == null ? settings.default_fee_bps : feeBps;
  const validWinner = parseSide(winnerSide);
  winnerMultiplier(score);
  const admin = adminInfo(ctx);
  const state = loadState(ctx, admin.key);
  const players = sourceText ? playersFromRepliedList(ctx, sourceText) : playersFromEntries(ctx);

  const totalK = players.reduce((sum, p) => sum + p.K, 0);
  const totalB = players.reduce((sum, p) => sum + p.B, 0);
  if (totalK !== totalB) {
    throw new Error(`Taruhan tidak balance! Kecil: ${formatMinor(totalK)}, Besar: ${formatMinor(totalB)}`);
  }

  const gameBalance = Math.floor(totalK / (settings.unit_multiplier * 100));

  const winnerKey = validWinner;
  const loserKey = validWinner === 'K' ? 'B' : 'K';
  const winners = players.filter((p) => p[winnerKey] > 0);
  const losers = players.filter((p) => p[loserKey] > 0);
  const saldo = { ...state.saldo };
  const hutang = { ...state.hutang };
  const feeRecords = [];

  for (const player of losers) applyLoss(saldo, hutang, player, player[loserKey]);

  for (const player of winners) {
    const stake = player[winnerKey];
    const payoutBase = player.lf ? stake : stake * 2;
    const fee = applyBps(payoutBase, effectiveFeeBps);
    const nilaiMenang = payoutBase - fee;
    addWin(saldo, hutang, player.key, nilaiMenang);
    if (player.p) {
      saldo[player.key] = (saldo[player.key] || 0) - stake;
      if (saldo[player.key] <= 0) delete saldo[player.key];
    }
    feeRecords.push({ stake, gross: payoutBase, fee });
  }

  const gameNumber = state.gameData.length + 1;
  const games = [...state.gameData, { number: gameNumber, winner: validWinner, score, balance: gameBalance }];

  const tags = aliasTagMap(ctx);
  const tagFor = (key) => {
    const row = tags.get(key);
    return row ? mentionHtml({ id: row.user_id, alias: row.alias }) : null;
  };
  const saldoRows = Object.entries(saldo)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, amount]) => ({ name: key, amount, tag: tagFor(key) }));
  const hutangRows = Object.entries(hutang)
    .filter(([, value]) => value < 0)
    .sort((a, b) => a[1] - b[1])
    .map(([key, amount]) => ({ name: key, amount, tag: tagFor(key) }));

  const result = {
    adminLabel: admin.label,
    browser: state.browser,
    device: state.device,
    games,
    saldo: saldoRows,
    hutang: hutangRows,
    totalSaldo: saldoRows.reduce((sum, row) => sum + row.amount, 0),
    winnerSide: validWinner,
    score,
    feeBps: effectiveFeeBps,
    feeLabel: percentLabel(effectiveFeeBps),
    net: saldoRows.reduce((sum, row) => sum + row.amount, 0) + hutangRows.reduce((sum, row) => sum + row.amount, 0)
  };

  if (persist) {
    ctx.repos.db.transaction(() => {
      ctx.repos.recapStates.upsert({
        groupId: ctx.chatId,
        adminKey: admin.key,
        adminLabel: admin.label,
        browser: state.browser,
        device: state.device,
        gameData: games,
        saldo,
        hutang
      });
      const round = getOpenRound(ctx, false);
      const names = new Set([...Object.keys(saldo), ...Object.keys(hutang), ...players.map((p) => p.key)]);
      for (const key of names) {
        const known = ctx.repos.aliases.findUserByName(ctx.chatId, key);
        const userId = known || syntheticUserId(key);
        if (!known) ensureUser(ctx, userId, { firstName: key });
        const before = ctx.repos.balances.ensure(ctx.chatId, userId);
        const target = saldo[key] ?? hutang[key] ?? 0;
        const delta = target - (before.lw_balance || 0);
        if (delta !== 0) {
          const after = ctx.repos.balances.update(ctx.chatId, userId, { lw_balance: target });
          ctx.repos.transactions.add({
            groupId: ctx.chatId, userId, type: 'recap', amount: delta,
            balanceAfter: after.lw_balance, refType: 'round', refId: round ? round.id : null
          });
        }
      }
      for (const record of feeRecords) {
        if (record.fee > 0 && round) {
          ctx.repos.fees.add({
            groupId: ctx.chatId, roundId: round.id, side: validWinner,
            gross: record.gross, fee: record.fee, net: record.gross - record.fee, feeBps: effectiveFeeBps
          });
        }
      }
      ctx.repos.audit(ctx.chatId, ctx.senderId, 'recap.run', `${validWinner} ${score} ${effectiveFeeBps}`);
      if (round) {
        ctx.repos.rounds.update(round.id, { status: 'stopped', k_closed: 1, b_closed: 1 });
        ctx.repos.rounds.create(ctx.chatId, settings.unit_multiplier);
        ctx.repos.audit(ctx.chatId, ctx.senderId, 'round.auto_next', `after recap round ${round.round_no}`);
      }
    })();
  }
  return result;
}

function resetLw(ctx) {
  const run = ctx.repos.db.transaction(() => {
    const states = ctx.repos.recapStates.reset(ctx.chatId);
    const info = ctx.repos.db.prepare('UPDATE player_balances SET lw_balance = 0 WHERE group_id = ? AND lw_balance != 0').run(ctx.chatId);
    const roundsReset = ctx.repos.rounds.reset(ctx.chatId);
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'recap.reset_lw', `${states}:${info.changes}:${roundsReset}`);
    return info.changes;
  });
  const count = run();
  return `🧹 LW direset: ${count} saldo pemain dinolkan, riwayat game & utang LW dihapus.`;
}

function setRecapField(ctx, field, rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) throw new Error(`Format: ${field === 'browser' ? '/setbrowser' : '/setdevice'} NAMA`);
  const admin = adminInfo(ctx);
  const state = loadState(ctx, admin.key);
  ctx.repos.recapStates.upsert({
    groupId: ctx.chatId,
    adminKey: admin.key,
    adminLabel: admin.label,
    browser: field === 'browser' ? value : state.browser,
    device: field === 'device' ? value : state.device,
    gameData: state.gameData,
    saldo: state.saldo,
    hutang: state.hutang
  });
  ctx.repos.audit(ctx.chatId, ctx.senderId, `recap.set_${field}`, value);
  return `✅ ${field === 'browser' ? 'Browser' : 'Device'} disimpan: ${value}`;
}

function calculateFee(ctx, side) {
  const winner = parseSide(side);
  const round = getOpenRound(ctx, false);
  if (!round) throw new Error('Belum ada ronde aktif. Aktifkan dengan .on dulu.');
  const gross = ctx.repos.entries.list(round.id)
    .filter((entry) => entry.side === winner)
    .reduce((sum, entry) => sum + entry.amount, 0);
  const settings = ctx.repos.settings.get(ctx.chatId);
  const fee = applyBps(gross, settings.default_fee_bps);
  const net = gross - fee;
  const id = ctx.repos.db.transaction(() => {
    const recordId = ctx.repos.fees.add({
      groupId: ctx.chatId, roundId: round.id, side: winner,
      gross, fee, net, feeBps: settings.default_fee_bps
    });
    ctx.repos.audit(ctx.chatId, ctx.senderId, 'fee.calculate', `${winner}:${fee}`);
    return recordId;
  })();
  return { id, gross, fee, net, feeBps: settings.default_fee_bps, side: winner };
}

function parseRekapArgs(args, defaultFeeBps) {
  const parts = [...(args || [])];
  let feeBps = defaultFeeBps;
  let winnerSide = null;
  let score = '2-0';
  for (const part of parts) {
    const value = String(part).trim();
    if (/^[KB]$/i.test(value)) {
      winnerSide = value.toUpperCase();
    } else if (/^\d+-\d+$/.test(value)) {
      score = value;
    } else if (!/^fee$/i.test(value) && /^\d+(?:[.,]\d{1,2})%?$/.test(value)) {
      feeBps = parseBps(value);
    }
  }
  if (!winnerSide) throw new Error('Format: /rekapwin [FEE%] K|B [SKOR] (balas ke daftar)');
  return { feeBps, winnerSide, score };
}

module.exports = { calculateRecap, recapResultText, runRecap, calculateFee, parseRekapArgs, syntheticUserId, setRecapField, resetLw };
