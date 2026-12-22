'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

const reply = (senderId, extra = {}) => ({ senderId, messageId: 9200 + senderId, text: 'player', ...extra });

test('remaining command surface: side close, remove, aliases, own and group access', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({ text: '.cb' });
  assert.match(t.lastText(), /Sisi B ditutup/);
  await t.send({ text: 'B1' });
  assert.match(t.lastText(), /Sisi B sudah ditutup/);
  await t.send({ text: '.ok' });

  await t.send({ text: 'K5', senderId: 201, firstName: 'Budi' });
  await t.send({ text: '.sv Budi', reply: reply(201, { firstName: 'Budi', username: 'budi' }) });
  await t.send({ text: '.h Budi' });
  assert.match(t.lastText(), /Budi dihapus dari daftar/);
  assert.equal(t.repos.entries.list(t.repos.rounds.getOpen(-1001).id).length, 0);

  await t.send({ text: '.rs' });
  await t.send({ text: '.undors' });
  assert.match(t.lastText(), /Status daftar sebelumnya dikembalikan/);

  await t.send({ text: 'K5', senderId: 320, firstName: 'Cici' });
  await t.send({ text: '.sv Cici', reply: reply(320, { firstName: 'Cici' }) });
  await t.send({ text: '.svdel Cici' });
  assert.match(t.lastText(), /Alias untuk pengguna/);
  await t.send({ text: '.sv Cici', reply: reply(320, { firstName: 'Cici' }) });
  await t.send({ text: '.delsv Cici' });
  assert.match(t.lastText(), /Alias untuk pengguna/);

  await t.send({ text: '.sv Budi', reply: reply(201, { firstName: 'Budi' }) });
  await t.send({ text: '.svown', reply: reply(201, { firstName: 'Budi' }) });
  await t.send({ text: '.delallsv' });
  assert.match(t.lastText(), /alias OWN dipertahankan/);
  assert.equal(t.repos.aliases.get(-1001, 201).alias, 'Budi');
  await t.send({ text: '.unsvown 201' });
  assert.match(t.lastText(), /Status OWN dihapus/);
  await t.send({ text: '.svown', reply: reply(320, { firstName: 'Cici' }) });
  await t.send({ text: '.svdelown 320' });
  assert.match(t.lastText(), /Status OWN dihapus/);
  assert.equal(t.repos.own.get(-1001, 320), undefined);
  await t.send({ text: '.svown', reply: reply(320, { firstName: 'Cici' }) });
  await t.send({ text: '.svdelownall' });
  assert.match(t.lastText(), /akun OWN dihapus/);

  await t.send({ text: '.svsync' });
  assert.match(t.lastText(), /alias dinormalisasi/);

  t.repos.balances.update(-1001, 320, { pin_balance: 300, p_status: 1 });
  await t.send({ text: '.kall' });
  assert.match(t.lastText(), /Saldo pin K diterapkan/);

  await t.send({ text: '.addakses -2004' });
  await t.send({ chatId: -2004, text: '.delakses' });
  assert.match(t.lastText(), /Izin grup dihapus/);
  assert.equal(t.repos.groups.getGroup(-2004).authorized, 0);
  t.db.close();
});

test('.rk totals replied K/B list and keeps DB totals without reply', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.on' });
  await t.send({
    text: '.rk',
    reply: { senderId: 999, messageId: 1, text: 'K :\nA 10\n\nB :\nL 10' }
  });
  assert.equal(t.lastText(), '💰 Total K: 10,000\n💰 Total B: 10,000\n📏 Selisih: 0');

  await t.send({ text: 'K5' });
  await t.send({ text: '.rk' });
  assert.match(t.lastText(), /Total K: 5,000/);
  assert.match(t.lastText(), /Total B: 0/);
  t.db.close();
});

test('permission matrix override and group authorization required for non-owner', async () => {
  const t = setup();
  await t.send({ text: '.addakses' });
  await t.send({ text: '.akses 777 user' });
  await t.send({ senderId: 777, text: '.status' });
  assert.match(t.lastText(), /STATUS BOT/);
  await t.send({ senderId: 777, text: '.on' });
  assert.match(t.lastText(), /tidak memiliki akses/);

  process.env.PERMISSION_MATRIX_JSON = JSON.stringify({ status: 'admin' });
  await t.send({ senderId: 777, text: '.status' });
  assert.match(t.lastText(), /tidak memiliki akses/);
  delete process.env.PERMISSION_MATRIX_JSON;

  const sentBefore = t.telegram.sent.length;
  await t.send({ chatId: -3000, senderId: 999, text: '.ping' });
  assert.equal(t.telegram.sent.length, sentBefore, 'owner ignored in unauthorized group');
  await t.send({ chatId: -3000, senderId: 999, text: '.addakses' });
  assert.match(t.lastText(), /Grup diizinkan/);
  await t.send({ chatId: -3000, senderId: 999, text: '.ping' });
  assert.match(t.lastText(), /Pong: 7 ms/);
  await t.send({ chatId: -3000, senderId: 888, text: '.status' });
  assert.match(t.lastText(), /tidak memiliki akses/);
  t.db.close();
});
