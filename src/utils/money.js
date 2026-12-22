'use strict';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function assertSafe(value, label) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_SAFE) {
    throw new RangeError(`${label} is outside the safe integer range`);
  }
  return value;
}

function normalizeDecimalText(body) {
  // Thousands separators printed by formatMinor use commas, e.g. 10,000.
  // Indonesian style also appears in lists, e.g. 1.500 or 1.500,50.
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(body)) return body.replace(/,/g, '');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(body)) return body.replace(/\./g, '').replace(',', '.');
  return body.replace(/,/g, '.');
}

// Input number is in "units". One unit equals `unitMultiplier` rupiah.
// Stored value is minor rupiah (1/100 rupiah), always integer.
function parseAmountToMinor(raw, unitMultiplier = 1000) {
  let text = String(raw == null ? '' : raw).trim().replace(/\s+/g, '');
  if (!text) throw new Error('Jumlah wajib diisi');
  let forcedThousands = false;
  let body = text;
  if (/rb$/i.test(body)) {
    forcedThousands = true;
    body = body.slice(0, -2);
  }
  body = normalizeDecimalText(body);
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(body);
  if (!match) throw new Error(`Jumlah tidak valid: ${raw}`);
  const multiplier = forcedThousands ? 1000 : unitMultiplier;
  if (![1, 1000].includes(multiplier)) throw new Error(`Pengali satuan tidak didukung: ${multiplier}`);
  const whole = Number(match[1]);
  const fraction = Number((match[2] || '') + '0'.slice(0, 2 - (match[2] || '').length) || 0);
  const inputMinor = assertSafe(whole * 100 + fraction, 'amount');
  return assertSafe(inputMinor * multiplier, 'amount');
}

function parseBps(raw) {
  const text = String(raw == null ? '' : raw).trim().replace(/,/g, '.');
  const match = /^(\d+)(?:\.(\d{1,2}))?%?$/.exec(text);
  if (!match) throw new Error(`Persentase tidak valid: ${raw}`);
  const whole = Number(match[1]);
  const fraction = Number((match[2] || '') + '0'.slice(0, 2 - (match[2] || '').length) || 0);
  const bps = whole * 100 + fraction;
  if (bps < 0 || bps > 10000) throw new Error('Persentase harus antara 0 dan 100');
  return assertSafe(bps, 'fee');
}

function percentLabel(bps) {
  if (bps % 100 === 0) return String(bps / 100);
  return String(bps / 100);
}

function applyBps(amountMinor, bps) {
  assertSafe(amountMinor, 'amount');
  assertSafe(bps, 'bps');
  return Math.floor((amountMinor * bps) / 10000);
}

function applyRatio(amountMinor, numerator, denominator) {
  assertSafe(amountMinor, 'amount');
  return Math.floor((amountMinor * numerator) / denominator);
}

function formatMinor(minor) {
  assertSafe(minor, 'amount');
  const negative = minor < 0;
  const absolute = Math.abs(minor);
  const whole = Math.floor(absolute / 100);
  const fraction = absolute % 100;
  const wholeText = whole.toLocaleString('en-US');
  const sign = negative ? '-' : '';
  if (fraction === 0) return sign + wholeText;
  return `${sign}${wholeText}.${String(fraction).padStart(2, '0')}`;
}

function formatMinorFloor(minor) {
  assertSafe(minor, 'amount');
  const negative = minor < 0;
  const absolute = Math.abs(minor);
  const whole = Math.floor(absolute / 100);
  const wholeText = whole.toLocaleString('en-US');
  const sign = negative ? '-' : '';
  return sign + wholeText;
}

function formatBet(minor, perakMode) {
  if (perakMode && minor > 0 && minor % 100000 === 0) {
    return `${minor / 100000}rb`;
  }
  return formatMinor(minor);
}

function dropDecimals(minor) {
  return Math.floor(minor / 100) * 100;
}

module.exports = {
  parseAmountToMinor,
  parseBps,
  percentLabel,
  applyBps,
  applyRatio,
  formatMinor,
  formatMinorFloor,
  formatBet,
  dropDecimals,
  assertSafe
};
