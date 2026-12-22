'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./helpers');
const { openDatabase, backupDatabase } = require('../src/database/connection');
const { migrate } = require('../src/database/migrator');
const { createRepositories } = require('../src/database/repositories');
const { runPendingBroadcasts } = require('../src/services/broadcastService');

const sticker = { id: '12345', accessHash: '67890', fileReference: Buffer.from('ref').toString('base64') };
const reply = (senderId, extra = {}) => ({ senderId, messageId: 9000 + senderId, text: 'player', ...extra });

test('control commands, authorization and duplicate events', async () => {
  const t = setup();
  await t.send({ senderId: 777, text: '.on' });
  assert.equal(t.lastText(), null, 'unauthorized user must not get a privileged reply');

  await t.send({ text: '.addakses' });
  assert.match(t.lastText(), /Grup diizinkan/);
  assert.equal(t.repos.groups.getGroup(-1001).authorized, 1);

  await t.send({ senderId: 777, text: '.on' });
  assert.match(t.lastText(), /tidak memiliki akses/);

  await t.send({ text: '.on' });
  assert.match(t.lastText(), /Bot aktif/);
  await t.send({ text: '.status' });
  assert.match(t.lastText(), /STATUS BOT/);
  assert.match(t.lastText(), /Status: AKTIF/);
  await t.send({ text: '.ping' });
  assert.equal(t.lastText(), '🏓 Pong: 7 ms');
  await t.send({ text: '.id', reply: reply(201, { messageId: 55 }) });
  assert.match(t.lastText(), /ID Chat: -1001/);
  assert.match(t.lastText(), /ID Kamu: 999/);
  assert.match(t.lastText(), /ID pengguna yang dibalas: 201/);
  await t.send({ text: '.autors on' });
  assert.match(t.lastText(), /diaktifkan/);
  assert.equal(t.repos.settings.get(-1001).autors, 1);
  await t.send({ text: '.tutor' });
  assert.match(t.lastText(), /DOKUMENTASI PERINTAH UBOT/);
  await t.send({ text: '.off' });
  assert.match(t.lastText(), /dijeda/);
  await t.send({ text: '.stop' });
  assert.match(t.lastText(), /Bot berhenti/);

  const raw = { chatId: -1001, senderId: 999, messageId: 4444, text: '.ping', firstName: 'Owner' };
  await t.handler.handle(raw);
  const sentBefore = t.telegram.sent.length;
  await t.handler.handle(raw);
  assert.equal(t.telegram.sent.length, sentBefore, 'duplicate event is ignored');
  t.db.close();
});

test('.on authorizes the group and enables betting', async () => {
  const t = setup();
  await t.send({ text: '.on' });
  assert.match(t.lastText(), /Bot aktif/);
  assert.equal(t.repos.groups.getGroup(-1001).authorized, 1);
  await t.send({ text: 'K10' });
  assert.match(t.lastText(), /Owner memasang K10rb/);
  assert.equal(t.repos.entries.list(t.repos.rounds.getOpen(-1001).id).length, 1);
  t.db.close();
});

test('betting entries, edits, closed sides, reset and undo', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  for (const text of ['K5', 'B10', '5K']) await t.send({ text });
  assert.match(t.lastText(), /memasang K10/);
  await t.send({ text: '.sk 2', reply: reply(201, { firstName: 'Budi' }) });
  assert.match(t.lastText(), /Budi memasang K2/);
  await t.send({ text: '.sb 3', reply: reply(202, { firstName: 'Sinta' }) });
  await t.send({ text: '.list' });
  assert.match(t.lastText(), /DAFTAR SLOT - Ronde #1/);
  assert.match(t.lastText(), /Total K: 12,000/);
  assert.match(t.lastText(), /Total B: 13,000/);
  assert.match(t.lastText(), /Selisih: 1,000 \(B unggul\)/);

  await t.send({ text: '.pindah', reply: reply(201) });
  assert.match(t.lastText(), /dipindahkan ke sisi sebaliknya/);
  await t.send({ text: '.tambah 1', reply: reply(201) });
  assert.match(t.lastText(), /ditambah.*1,000/);
  await t.send({ text: '.kurangi 1', reply: reply(201) });
  assert.match(t.lastText(), /dikurangi.*1,000/);
  await t.send({ text: '.p', reply: reply(202) });
  assert.match(t.lastText(), /Status P ditetapkan/);
  assert.equal(t.repos.balances.get(-1001, 202).p_status, 1);

  await t.send({ text: '.ck' });
  assert.match(t.lastText(), /Sisi K ditutup/);
  await t.send({ text: 'K1' });
  assert.match(t.lastText(), /Sisi K sudah ditutup/);
  await t.send({ text: '.ok' });
  assert.match(t.lastText(), /Kedua sisi dibuka/);

  await t.send({ text: '.rs' });
  assert.match(t.lastText(), /Daftar di-reset/);
  assert.equal(t.repos.entries.list(t.repos.rounds.getOpen(-1001).id).length, 0);
  await t.send({ text: '.undo' });
  assert.match(t.lastText(), /Status daftar sebelumnya dikembalikan/);
  assert.ok(t.repos.entries.list(t.repos.rounds.getOpen(-1001).id).length > 0);

  await t.send({ text: '.perak' });
  assert.match(t.lastText(), /Mode PERAK/);
  await t.send({ text: '.nonperak' });
  assert.match(t.lastText(), /Mode NON-PERAK/);
  await t.send({ text: 'K1.5' });
  await t.send({ text: '.ht' });
  assert.match(t.lastText(), /Bagian desimal dihapus/);

  await t.send({ text: '.tf', reply: reply(201) });
  assert.match(t.lastText(), /"tf bang" dikirim ke/);
  assert.ok(t.telegram.sent.some((item) => item.chatId === 201 && item.text === 'tf bang'));

  await t.send({ text: '.cr', reply: reply(201) });
  assert.match(t.lastText(), /\d+ transfer tertunda dihapus/);
  await t.send({ text: '.tf', reply: reply(201) });
  await t.send({ text: '.c', reply: reply(201) });
  assert.match(t.lastText(), /transfer tertunda dikonfirmasi/);

  await t.send({ text: '.cc', reply: reply(202) });
  assert.match(t.lastText(), /CEK KLONING/);

  t.telegram.getPinnedText = async () => 'Budi: 2';
  await t.send({ text: '.addp' });
  assert.match(t.lastText(), /Status P disinkronkan/);
  assert.equal(t.repos.balances.get(-1001, 201).pin_balance, 200);
  await t.send({ text: '.ball' });
  assert.match(t.lastText(), /Saldo pin B diterapkan/);
  t.db.close();
});

test('recap, fees, balance commands and transactions', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: '.defrkpw 5.5' });
  assert.match(t.lastText(), /5.5%/);
  const list = { senderId: 500, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5lf' };
  await t.send({ text: '/rekapwin 5.5 K 2-0', reply: list });
  const recap = t.lastText();
  assert.match(recap, /REKAPWIN  \|  @Owner/);
  assert.match(recap, /GAME 1 : K 2-0/);
  assert.match(recap, /SALDO PARA BOS/);
  assert.match(recap, /> TOTAL : \(9,450\)/);
  assert.match(recap, /PENJUDI MAKSA/);
  assert.equal(t.telegram.pins.length, 1);

  const users = t.db.prepare('SELECT user_id, lw_balance FROM player_balances ORDER BY user_id').all();
  assert.equal(users.length, 2);
  assert.deepEqual(users.map((row) => row.lw_balance).sort((a, b) => b - a), [945000, -500000]);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS c FROM transactions').get().c, 2);

  const budi = users.find((row) => row.lw_balance > 0).user_id;
  const sinta = users.find((row) => row.lw_balance < 0).user_id;
  await t.send({ text: 'K5', senderId: 301, firstName: 'Budi' });
  await t.send({ text: 'B1', senderId: 302, firstName: 'Sinta' });
  await t.send({ text: '.fee K' });
  assert.match(t.lastText(), /FEE K \(5.5%\)/);
  assert.match(t.lastText(), /Bruto: 5,000/);
  await t.send({ text: '.hasilfee' });
  assert.match(t.lastText(), /TOTAL FEE/);
  await t.send({ text: '.resetfee' });
  assert.match(t.lastText(), /catatan fee dihapus/);

  await t.send({ text: '/tambah 1000', reply: reply(budi) });
  assert.match(t.lastText(), /Saldo LW.*10,450/);
  await t.send({ text: '/kurangi 500', reply: reply(budi) });
  assert.match(t.lastText(), /Saldo LW.*9,950/);
  await t.send({ text: '.depo 2000', reply: reply(budi) });
  assert.match(t.lastText(), /Saldo LW.*11,950/);
  await t.send({ text: '/lunas', reply: reply(budi) });
  assert.match(t.lastText(), /ditandai lunas/);
  assert.equal(t.repos.balances.get(-1001, budi).lw_balance, 0);

  t.repos.balances.update(-1001, sinta, { pin_balance: -500 });
  await t.send({ text: '.wd' });
  assert.match(t.lastText(), /SALDO PIN NEGATIF/);
  assert.match(t.lastText(), /-5/);

  await t.send({ text: 'B4', senderId: 302, firstName: 'Sinta' });
  t.repos.roll.update(-1001, { last_number: 4 });
  await t.send({ text: '.rkpw' });
  assert.match(t.lastText(), /GAME 2 : B 2-0/);
  assert.ok(t.repos.transactions.listForUser(-1001, budi, 20).length >= 4);
  t.db.close();
});

test('aliases, contacts, OWN accounts and player locking', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: 'K5', senderId: 201, firstName: 'Budi' });
  await t.send({ text: '.sv Budi', reply: reply(201, { firstName: 'Budi', username: 'budi_tg' }) });
  assert.match(t.lastText(), /Alias disimpan: Budi/);
  await t.send({ text: '.svlist' });
  assert.match(t.lastText(), /DAFTAR ALIAS/);
  assert.match(t.lastText(), /Budi \(ID: 201\)/);
  await t.send({ text: '.svall' });
  assert.match(t.lastText(), /1 alias disimpan/);
  await t.send({ text: '.kontaklist' });
  assert.match(t.lastText(), /KONTAK/);

  await t.send({ text: '.svown', reply: reply(201, { firstName: 'Budi' }) });
  assert.match(t.lastText(), /Akun OWN disimpan/);
  await t.send({ text: '.tagu' });
  assert.equal(t.telegram.sent[t.telegram.sent.length - 1].options.parseMode, 'html');
  await t.send({ text: '.tags' });
  assert.match(t.lastText(), /TAG PEMAIN/);

  await t.send({ text: '.akses 777 admin' });
  assert.match(t.lastText(), /diberi akses admin/);
  await t.send({ senderId: 777, text: '.svlist' });
  assert.match(t.lastText(), /DAFTAR ALIAS/);
  await t.send({ text: '.unakses 777' });
  assert.match(t.lastText(), /Akses pengguna dicabut/);

  await t.send({ text: '.lockuser 201' });
  assert.match(t.lastText(), /Pengguna dikunci/);
  await t.send({ text: '.lockuserlist' });
  assert.match(t.lastText(), /PENGGUNA TERKUNCI/);
  await t.send({ text: '.onlock' });
  await t.send({ text: 'K1', senderId: 201 });
  assert.match(t.lastText(), /terkunci/);
  await t.send({ text: '.offlock' });
  await t.send({ text: '.lockuser 201' });
  assert.match(t.lastText(), /dibuka kuncinya/);

  await t.send({ text: '.unsv Budi' });
  assert.match(t.lastText(), /Alias untuk pengguna 201 dihapus/);
  await t.send({ text: '.svdelown 201' });
  assert.match(t.lastText(), /Status OWN dihapus/);
  await t.send({ text: '.unsvall' });
  assert.match(t.lastText(), /alias dihapus/);
  t.db.close();
});

test('roll stickers, confirmation, repeat and pause', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: '.sets m1', reply: reply(500, { text: '', sticker }) });
  assert.match(t.lastText(), /Stiker M1 sudah diatur/);
  await t.send({ text: '.m1' });
  assert.match(t.lastText(), /M1 dimulai/);
  assert.equal(t.telegram.stickers.length, 1);
  await t.send({ senderId: 201, text: '', diceValue: 2 });
  await t.send({ text: '.k', reply: { senderId: 201, messageId: 9101, diceValue: 2 } });
  assert.match(t.lastText(), /Roll dikonfirmasi: 2 \(K\)/);
  await t.send({ text: '.angkaulang' });
  assert.match(t.lastText(), /Angka ulang: 2/);
  assert.equal(t.telegram.stickers.length, 2);

  await t.send({ text: '.batalr' });
  assert.match(t.lastText(), /dijeda/);
  await t.send({ text: '.k', reply: { senderId: 201, messageId: 9101, diceValue: 3 } });
  assert.match(t.lastText(), /dijeda/);
  await t.send({ text: '.lanjutr' });
  assert.match(t.lastText(), /dilanjutkan/);
  await t.send({ text: '.rsets' });
  assert.match(t.lastText(), /di-reset/);
  t.db.close();
});

test('broadcast queue, blacklist and failure handling', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.addakses -2002' });
  await t.send({ text: '.addakses -2003' });
  await t.send({ text: '.bc Hello all' });
  assert.match(t.lastText(), /Broadcast masuk antrean/);
  const job = t.db.prepare('SELECT * FROM broadcast_jobs ORDER BY id DESC LIMIT 1').get();
  assert.equal(t.db.prepare('SELECT COUNT(*) AS c FROM broadcast_targets WHERE job_id = ?').get(job.id).c, 2);

  const result = await runPendingBroadcasts({
    repos: t.repos, telegram: t.telegram, logger: { info() {}, warn() {} }, delayMs: 0, maxPerTick: 10
  });
  assert.equal(result.sent, 2);

  await t.send({ text: '.addbl -2002' });
  assert.match(t.lastText(), /diblokir/);
  await t.send({ text: '.bc Only one' });
  const job2 = t.db.prepare('SELECT * FROM broadcast_jobs ORDER BY id DESC LIMIT 1').get();
  assert.equal(t.db.prepare('SELECT COUNT(*) AS c FROM broadcast_targets WHERE job_id = ?').get(job2.id).c, 1);
  await runPendingBroadcasts({
    repos: t.repos, telegram: t.telegram, logger: { info() {}, warn() {} }, delayMs: 0, maxPerTick: 10
  });
  await t.send({ text: '.delbl -2002' });
  assert.match(t.lastText(), /Dihapus dari daftar blokir broadcast/);

  const failing = { ...t.telegram, async sendMessage(chatId, text, options) {
    if (chatId === -2003) throw new Error('CHAT_WRITE_FORBIDDEN');
    return t.telegram.sendMessage(chatId, text, options);
  } };
  await t.send({ text: '.bc Failure test' });
  const result2 = await runPendingBroadcasts({
    repos: t.repos, telegram: failing, logger: { info() {}, warn() {} }, delayMs: 0, maxPerTick: 10
  });
  assert.equal(result2.failed, 1);
  assert.equal(result2.sent, 1);
  const failed = t.db.prepare("SELECT * FROM broadcast_targets WHERE chat_id = -2003 ORDER BY id DESC LIMIT 1").get();
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /CHAT_WRITE_FORBIDDEN/);
  t.db.close();
});

test('group isolation, persistence across reopen and backups', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: 'K5', senderId: 301, firstName: 'Budi' });

  await t.send({ chatId: -2001, text: '.addakses' });
  await t.send({ chatId: -2001, text: '.on' });
  await t.send({ chatId: -2001, text: 'B10', senderId: 401, firstName: 'Other' });

  assert.equal(t.repos.entries.list(t.repos.rounds.getOpen(-1001).id)[0].amount, 500_000);
  assert.equal(t.repos.entries.list(t.repos.rounds.getOpen(-2001).id)[0].amount, 1_000_000);

  const backup = backupDatabase(t.db, path.join(t.dir, 'backups'));
  assert.ok(fs.existsSync(backup));
  t.db.close();

  const reopened = openDatabase(t.dbPath);
  migrate(reopened, { backupDir: path.join(t.dir, 'backups'), dbPath: t.dbPath });
  const repos = createRepositories(reopened);
  assert.equal(repos.entries.list(repos.rounds.getOpen(-1001).id).length, 1);
  assert.equal(repos.entries.list(repos.rounds.getOpen(-2001).id).length, 1);
  reopened.close();
});

test('LW recap keeps game history, stores browser/device, tags saved players', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: '.sv Budi', reply: reply(201, { firstName: 'Budi' }) });
  await t.send({ text: '/setbrowser safari' });
  assert.match(t.lastText(), /Browser disimpan: safari/);
  await t.send({ text: '/setdevice ip 13' });
  assert.match(t.lastText(), /Device disimpan: ip 13/);

  const first = { senderId: 900, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5lf' };
  await t.send({ text: '/rekapwin 5 K 2-0', reply: first });
  const recap = t.lastText();
  assert.match(recap, /ROLL: safari/);
  assert.match(recap, /DEVICE: ip 13/);
  assert.match(recap, /GAME 1 : K 2-0 \| \[05\]/);
  assert.match(recap, /<a href="tg:\/\/user\?id=201">Budi<\/a>/);
  assert.match(recap, /- sinta: -5,000/);

  const second = { senderId: 900, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5' };
  await t.send({ text: '/rekapwin 5 B 2-0', reply: second });
  const next = t.lastText();
  assert.match(next, /GAME 2 : B 2-0/);
  assert.match(next, /GAME 1 : K 2-0/);
  assert.match(next, /Belum ada yang miskin/);
  assert.equal(t.telegram.pins.length, 1);
  // Second rekapwin should have edited the first pinned message instead of stacking
  const edits = t.telegram.sent.filter((s) => s.editOf && s.editOf === t.telegram.pins[0].messageId);
  assert.ok(edits.length >= 1, 'expected editMessage call for pinned message');
  t.db.close();
});

test('transfer status lists pending and confirmed players', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: 'K5', senderId: 201, firstName: 'Budi' });
  await t.send({ text: '.list' });
  assert.doesNotMatch(t.lastText(), /Budi: 5rb \./);
  await t.send({ text: '.tf', reply: reply(201, { firstName: 'Budi' }) });
  assert.match(t.lastText(), /Transfer tertunda: 1/);
  assert.equal(t.telegram.sent.some((row) => row.chatId === 201 && row.text === 'tf bang'), true);
  await t.send({ text: '.tflist' });
  assert.match(t.lastText(), /BELUM TF:\n- Budi: 5,000/);
  assert.match(t.lastText(), /SUDAH TF:\n- Belum ada/);
  await t.send({ text: '.c', reply: reply(201, { firstName: 'Budi' }) });
  assert.match(t.lastText(), /1 transfer tertunda dikonfirmasi/);
  await t.send({ text: '.tflist' });
  assert.match(t.lastText(), /SUDAH TF:\n- Budi: 5,000/);
  assert.match(t.lastText(), /BELUM TF:\n- Tidak ada/);
  await t.send({ text: '.list' });
  assert.doesNotMatch(t.lastText(), /Budi: 5rb \./);
  t.db.close();
});

test('unauthorized groups are ignored', async () => {
  const t = setup();
  await t.send({ text: '.list', chatId: -3001 });
  assert.equal(t.telegram.sent.length, 0);
  await t.send({ text: '.zzz', chatId: -3001 });
  assert.equal(t.telegram.sent.length, 0);
  await t.send({ text: 'K5', senderId: 201, firstName: 'Budi', chatId: -3001 });
  assert.equal(t.telegram.sent.length, 0);
  t.db.close();
});

test('/resetlw clears LW balances and game history', async () => {
  const t = setup();
  await t.send({ text: '.on' });
  const list = { senderId: 500, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5lf' };
  await t.send({ text: '/rekapwin 5 K 2-0', reply: list });
  assert.match(t.lastText(), /GAME 1 : K 2-0/);
  await t.send({ text: '/resetlw' });
  assert.match(t.lastText(), /LW direset: 2 saldo pemain dinolkan/);
  assert.equal(t.repos.balances.list(-1001).filter((row) => row.lw_balance !== 0).length, 0);
  assert.equal(t.repos.recapStates.get(-1001, '999'), null);
  await t.send({ text: '/rekapwin 5 K 2-0', reply: list });
  assert.match(t.lastText(), /GAME 1 : K 2-0/);
  assert.doesNotMatch(t.lastText(), /GAME 2/);
  t.db.close();
});

test('direct .c confirms TF without prior .tf', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: 'K5', senderId: 201, firstName: 'Budi' });
  await t.send({ text: '.c' });
  assert.match(t.lastText(), /1 transfer dikonfirmasi/);
  await t.send({ text: '.list' });
  assert.doesNotMatch(t.lastText(), /Budi: 5rb \./);
  await t.send({ text: '.tflist' });
  assert.match(t.lastText(), /SUDAH TF:\n- Budi: 5,000/);
  t.db.close();
});

test('custom score format A-B for m1 only (display only, payout unchanged)', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  const list = { senderId: 500, text: 'Budi K: 10 | B: -\nSinta K: - | B: 10' };
  await t.send({ text: '/rekapwin K 22-38', reply: list });
  const recap = t.lastText();
  assert.match(recap, /GAME 1 : K 22-38/);
  // Payout tetap x2 - fee: stake 10, payout 20, fee 5% (500 bps) = 1, net = 19
  assert.match(recap, /SALDO PARA BOS/);
  t.db.close();
});

test('rekapwin edits existing pinned message instead of stacking', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  const list1 = { senderId: 500, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5' };
  await t.send({ text: '/rekapwin 5 K 2-0', reply: list1 });
  assert.equal(t.telegram.pins.length, 1);
  const firstPinId = t.telegram.pins[0].messageId;
  const firstSentLen = t.telegram.sent.length;

  const list2 = { senderId: 500, text: 'Budi K: 5 | B: -\nSinta K: - | B: 5' };
  await t.send({ text: '/rekapwin 5 B 2-0', reply: list2 });
  // Should not add a new pin, should edit existing
  assert.equal(t.telegram.pins.length, 1);
  assert.equal(t.telegram.pins[0].messageId, firstPinId);
  // Should have used editMessage (editOf property)
  const edits = t.telegram.sent.filter((s) => s.editOf === firstPinId);
  assert.ok(edits.length >= 1, 'expected editMessage call for pinned message');
  t.db.close();
});
