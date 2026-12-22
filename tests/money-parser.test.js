'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMessage, parseBet, parseListText } = require('../src/core/commandParser');
const { parseAmountToMinor, parseBps, applyBps, formatMinor, dropDecimals } = require('../src/utils/money');

test('parses both K/B bet notations', () => {
  for (const [input, side, amount] of [['K5', 'K', '5'], ['B10', 'B', '10'], ['5K', 'K', '5'], ['10B', 'B', '10'], ['B1,5', 'B', '1.5']]) {
    const result = parseBet(input);
    assert.equal(result.side, side, input);
    assert.equal(result.amountRaw, amount, input);
  }
  assert.equal(parseBet('hello'), null);
});

test('parses commands and pin commands', () => {
  const command = parseMessage({ text: '.rekapwin 5.5 K 2-0' });
  assert.equal(command.type, 'command');
  assert.equal(command.name, 'rekapwin');
  assert.deepEqual(command.args, ['5.5', 'K', '2-0']);
  assert.equal(parseMessage({ text: 'ball' }).side, 'B');
  assert.equal(parseMessage({ text: 'kall' }).side, 'K');
  assert.equal(parseMessage({ text: 'tf bang' }).type, 'tfPhrase');
});

test('money uses integer minor units and basis points', () => {
  assert.equal(parseAmountToMinor('5', 1000), 500000);
  assert.equal(parseAmountToMinor('5', 1), 500);
  assert.equal(parseAmountToMinor('1.5', 1000), 150000);
  assert.equal(parseAmountToMinor('5rb', 1), 500000);
  assert.equal(parseAmountToMinor('0,05', 1), 5);
  assert.equal(parseBps('5.5'), 550);
  assert.equal(applyBps(100000, 550), 5500);
  assert.equal(formatMinor(150000), '1,500');
  assert.equal(dropDecimals(1555), 1500);
  assert.throws(() => parseAmountToMinor('abc', 1000));
  assert.throws(() => parseAmountToMinor('1.2345', 1000));
  assert.equal(parseAmountToMinor('10,000', 1), 1000000);
  assert.equal(parseAmountToMinor('1.500', 1), 150000);
});

test('parses list text with K/B side lines and simple balance lines', () => {
  const players = parseListText('Ahmad\nK: 5rb | B: -\nBudi\nK: - | B: 10rb', 1000, parseAmountToMinor);
  assert.deepEqual(players.map((p) => [p.name, p.K, p.B]), [['Ahmad', 500000, 0], ['Budi', 0, 1000000]]);
  const simple = parseListText('Sinta: 2500', 1, parseAmountToMinor);
  assert.deepEqual(simple.map((p) => [p.name, p.K]), [['Sinta', 250000]]);
});

test('parses bot .list output: emoji side headers, P marker, summary lines', () => {
  const text = [
    '📋 DAFTAR SLOT - Ronde #1',
    'K DIBUKA | B DIBUKA',
    '',
    '🎯 K',
    '  Pradipta (P): 37,800',
    '',
    '🎯 B',
    '  Budi: 10rb',
    '',
    '💰 Total K: 37,800',
    '💰 Total B: 10,000',
    '📏 Selisih: 27,800 (K unggul)'
  ].join('\n');
  const players = parseListText(text, 1000, parseAmountToMinor);
  assert.deepEqual(players.map((p) => [p.name, p.K, p.B]), [
    ['Pradipta', 3780000, 0],
    ['Budi', 0, 1000000]
  ]);
});
