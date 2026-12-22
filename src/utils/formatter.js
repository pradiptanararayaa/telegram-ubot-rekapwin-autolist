'use strict';

const { formatMinor, formatBet, formatMinorFloor } = require('./money');

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mentionHtml(user) {
  const id = user.id != null ? user.id : user.user_id;
  const name = escapeHtml(user.alias || user.first_name || user.username || `Pengguna ${id}`);
  return `<a href="tg://user?id=${id}">${name}</a>`;
}

function displayName(user) {
  if (!user) return 'Tidak diketahui';
  const id = user.id != null ? user.id : user.user_id;
  return user.alias || user.first_name || user.username || `Pengguna ${id}`;
}

function formatStatus(status) {
  const state = !status.settings.bot_enabled
    ? (status.round && status.round.status === 'stopped' ? 'DIHENTIKAN' : 'DIJEDA')
    : 'AKTIF';
  const lines = [
    '📊 STATUS BOT',
    `Grup: ${status.group.title || status.group.id}`,
    `Status: ${state}`,
    status.round ? `Ronde saat ini: #${status.round.round_no}` : 'Ronde saat ini: -',
    `💰 Total K: ${formatMinor(status.totals.K)}`,
    `💰 Total B: ${formatMinor(status.totals.B)}`,
    `📏 Selisih: ${formatMinor(Math.abs(status.totals.K - status.totals.B))}`
  ];
  return lines.join('\n');
}

function formatList(data) {
  const state = (closed) => (closed ? 'DITUTUP' : 'DIBUKA');
  if (!data.players.length) {
    return `📋 DAFTAR SLOT - Ronde #${data.round.round_no}\nBelum ada taruhan.\nK ${state(data.round.k_closed)} | B ${state(data.round.b_closed)}`;
  }
  const lines = [`📋 DAFTAR SLOT - Ronde #${data.round.round_no}`];
  lines.push(`K ${state(data.round.k_closed)} | B ${state(data.round.b_closed)}`);
  for (const side of ['K', 'B']) {
    lines.push('', side === 'K' ? '🎯 K' : '🎯 B');
    const players = data.players.filter((p) => p[side] > 0);
    if (!players.length) lines.push('  -');
    for (const player of players) {
      const marker = player.p_status ? ' (P)' : '';
      const tfMark = player.tf_pending ? ' .' : '';
      lines.push(`  ${displayName(player)}${marker}: ${formatBet(player[side], data.perak)}${tfMark}`);
    }
  }
  lines.push('', `💰 Total K: ${formatMinor(data.totals.K)}`, `💰 Total B: ${formatMinor(data.totals.B)}`);
  const diff = data.totals.K - data.totals.B;
  lines.push(`📏 Selisih: ${formatMinor(Math.abs(diff))}${diff === 0 ? '' : ` (${diff > 0 ? 'K' : 'B'} unggul)`}`);
  return lines.join('\n');
}

function formatRecap(result) {
  const lines = [
    '🧾 REKAP MENANG',
    `🏆 Pemenang: ${result.winnerSide}`,
    `⚔️ Skor: ${result.score}`,
    `💸 Fee: ${result.feeLabel}%`,
    '',
    '💰 SALDO PEMAIN:'
  ];
  for (const row of result.rows) {
    lines.push(`${row.sign} ${row.name}: ${row.amountLabel}`);
  }
  lines.push('', `🧮 Bersih: ${formatMinor(result.net)}`);
  return lines.join('\n');
}

function formatRekapWin(result) {
  const esc = escapeHtml;
  const admin = esc(String(result.adminLabel || '').replace(/^@/, ''));
  const lines = [`REKAPWIN  |  @${admin}`, '', `ROLL: ${esc(result.browser || 'TIDAK DIKETAHUI')}`, `DEVICE: ${esc(result.device || 'TIDAK DIKETAHUI')}`, ''];
  for (const game of result.games) {
    lines.push(`GAME ${game.number} : ${game.winner} ${game.score} | [${String(game.balance).padStart(2, '0')}]`);
  }
  lines.push('', 'SALDO PARA BOS💸:', `> TOTAL : (${formatMinorFloor(result.totalSaldo)})`);
  if (result.saldo.length) {
    for (const row of result.saldo) lines.push(`- ${row.tag || esc(row.name)}: ${formatMinorFloor(row.amount)}`);
  } else {
    lines.push('Belum ada yang kaya');
  }
  lines.push('', 'PENJUDI MAKSA🤣:');
  if (result.hutang.length) {
    for (const row of result.hutang) lines.push(`- ${row.tag || esc(row.name)}: ${formatMinorFloor(row.amount)}`);
  } else {
    lines.push('Belum ada yang miskin.');
  }
  return lines.join('\n');
}

function formatAliasList(rows) {
  if (!rows.length) return '📇 Belum ada alias tersimpan.';
  return ['📇 DAFTAR ALIAS', ...rows.map((row) => `${row.alias} (ID: ${row.user_id})${row.is_own ? ' [OWN]' : ''}`)].join('\n');
}

function formatLocked(rows) {
  if (!rows.length) return '🔓 Tidak ada pengguna terkunci.';
  return ['🔒 PENGGUNA TERKUNCI', ...rows.map((row) => `${displayName(row)} (ID: ${row.user_id})`)].join('\n');
}

function formatContactList(rows) {
  if (!rows.length) return '📒 Tidak ada kontak ditemukan.';
  return ['📒 KONTAK', ...rows.map((row) => {
    const label = row.alias || row.first_name || row.username || `ID ${row.user_id}`;
    return `${label} (ID: ${row.user_id})${row.username ? ` @${row.username}` : ''}`;
  })].join('\n');
}

module.exports = { escapeHtml, mentionHtml, displayName, formatStatus, formatList, formatRecap, formatRekapWin, formatAliasList, formatLocked, formatContactList };
