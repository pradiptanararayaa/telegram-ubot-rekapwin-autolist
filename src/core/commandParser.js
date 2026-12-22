'use strict';

const COMMAND_PATTERN = /^([./])([A-Za-z][A-Za-z0-9]*)(?:\s+([\s\S]*))?$/;
const BET_PREFIX = /^([KB])(\d+(?:[.,]\d{1,2})?)(RB)?$/i;
const BET_SUFFIX = /^(\d+(?:[.,]\d{1,2})?)(RB)?([KB])$/i;

function normalizeText(text) {
  return String(text == null ? '' : text).replace(/\u00a0/g, ' ').trim();
}

function parseBet(text) {
  const compact = normalizeText(text).replace(/\s+/g, '');
  let match = BET_PREFIX.exec(compact);
  if (match) {
    const side = match[1].toUpperCase();
    const amountRaw = match[2].replace(',', '.');
    const rb = Boolean(match[3]);
    return { side, amountRaw, forcedThousands: rb || /rb$/i.test(amountRaw), raw: compact };
  }
  match = BET_SUFFIX.exec(compact);
  if (match) {
    const side = match[3].toUpperCase();
    const amountRaw = match[1].replace(',', '.');
    const rb = Boolean(match[2]);
    return { side, amountRaw, forcedThousands: rb, raw: compact };
  }
  return null;
}

function parseCommand(text) {
  const match = COMMAND_PATTERN.exec(normalizeText(text));
  if (!match) return null;
  const prefix = match[1];
  const name = match[2].toLowerCase();
  const rest = match[3] ? match[3].trim() : '';
  const args = rest ? rest.split(/\s+/) : [];
  return { prefix, name, args, argsText: rest };
}

function parseMessage(input = {}) {
  const text = normalizeText(input.text);
  const reply = input.reply || null;
  const lowered = text.toLowerCase();

  if (lowered === 'tf bang') {
    return { type: 'tfPhrase', rawText: text };
  }

  const command = parseCommand(text);
  if (command) {
    return { type: 'command', ...command, rawText: text };
  }

  if (lowered === 'ball' || lowered === 'kall') {
    return { type: 'pinApply', side: lowered === 'ball' ? 'B' : 'K', rawText: text };
  }

  const bet = parseBet(text);
  if (bet) {
    return { type: 'bet', ...bet, replyPresent: Boolean(reply), rawText: text };
  }

  return { type: 'unknown', rawText: text };
}

// Parse one player line. Supports "A 10", "A: 10", "A 10lf", "A 10 p".
function parsePlayerLine(line) {
  const cleaned = String(line || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (!cleaned) return null;

  const named = /^(.+?)\s*[:=]\s*(.+)$/u.exec(cleaned);
  if (named) {
    const parsed = parsePlayerLine(named[2]);
    if (parsed) return { ...parsed, name: named[1].trim() };
  }

  const tokens = cleaned.split(/\s+/);
  const nameParts = [];
  let amountRaw = null;
  let lf = false;
  let p = false;
  let sawNumber = false;

  for (const token of tokens) {
    const match = /^(\d+(?:[.,]\d+)*)(rb)?(lf|p|lfp|plf)?$/i.exec(token);
    if (match) {
      amountRaw = match[1] + (match[2] || '');
      sawNumber = true;
      if (match[3]) {
        const flag = match[3].toLowerCase();
        lf = flag.includes('lf');
        p = flag.includes('p');
      }
      continue;
    }
    const flag = token.toLowerCase();
    if (sawNumber && (flag === 'lf' || flag === 'p' || flag === 'lfp' || flag === 'plf')) {
      lf = flag.includes('lf');
      p = flag.includes('p');
      continue;
    }
    nameParts.push(token.replace(/[:=]+$/, ''));
  }

  if (amountRaw == null || !nameParts.length) return null;
  return { name: nameParts.join(' ').trim(), amountRaw, lf, p };
}

// Parse the bot's own .list-style text (or a simple pinned balance list) into players.
// Supported lines:
//   K :                 (section header)
//   A 10                (player inside current section)
//   NAME K: 5rb | B: 10rb
//   NAMA 5000
//   NAMA: 5000
function parseListText(text, unitMultiplier, parseAmountToMinor) {
  const players = [];
  const byName = new Map();
  let mode = null;
  let currentName = null;
  // Bot .list output prints rupiah values (plus optional "rb"), never raw units.
  const amountMultiplier = /(?:daftar slot|slot list)/i.test(String(text || '')) ? 1 : unitMultiplier;
  const parseAmt = (raw) => parseAmountToMinor(raw, amountMultiplier);

  function splitFlags(raw) {
    let value = String(raw || '').trim();
    let lf = false;
    let p = false;
    const m = /^(.*?)(lfp|plf|lf|p)$/i.exec(value);
    if (m) {
      value = m[1].trim();
      const flag = m[2].toLowerCase();
      lf = flag.includes('lf');
      p = flag.includes('p');
    }
    return { value, lf, p };
  }

  function cleanName(name) {
    return String(name || '')
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .replace(/\s*\(P\)\s*$/iu, '')
      .replace(/\s+(lfp|plf|lf|p)$/i, '')
      .trim();
  }

  function addPlayer(name, side, amount, flags = {}) {
    const key = name.toLowerCase();
    let player = byName.get(key);
    if (!player) {
      player = { name, K: 0, B: 0, lf: false, p: false };
      byName.set(key, player);
      players.push(player);
    }
    player[side] += amount;
    if (flags.lf) player.lf = true;
    if (flags.p) player.p = true;
  }

  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;
    const bare = line.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (/^(slot list|daftar slot)\b/i.test(bare)) continue;
    if (/^(total k|total b|k total|b total|difference|total|selisih)\b/i.test(bare)) continue;
    if (/^k\s*(open|closed|dibuka|ditutup)\s*\|\s*b\s*(open|closed|dibuka|ditutup)$/i.test(bare)) continue;
    line = bare;

    const sideLine = /^(?:(.+?)\s+)?K\s*:\s*([^|]+?)\s*\|\s*B\s*:\s*(.+)$/i.exec(line);
    if (sideLine) {
      const rawName = sideLine[1] || currentName || '';
      const name = cleanName(rawName);
      const kFlag = splitFlags(sideLine[2]);
      const bFlag = splitFlags(sideLine[3]);
      if (name) {
        const k = kFlag.value === '-' ? 0 : parseAmt(kFlag.value);
        const b = bFlag.value === '-' ? 0 : parseAmt(bFlag.value);
        addPlayer(name, 'K', k, kFlag);
        addPlayer(name, 'B', b, bFlag);
      }
      currentName = null;
      continue;
    }

    const header = /^(k|kecil|b|besar)\s*:?\s*$/i.exec(line);
    if (header) {
      mode = header[1].toLowerCase().startsWith('k') ? 'K' : 'B';
      continue;
    }

    const inlineHeader = /^(k|kecil|b|besar)\s*:\s*(.+)$/i.exec(line);
    if (inlineHeader) {
      mode = inlineHeader[1].toLowerCase().startsWith('k') ? 'K' : 'B';
      line = inlineHeader[2].trim();
    }

    const player = parsePlayerLine(line);
    if (player) {
      const name = cleanName(player.name);
      const amount = parseAmt(player.amountRaw);
      if (name) addPlayer(name, mode || 'K', amount, { lf: player.lf || /\(?lf\)?/i.test(line), p: player.p || /\(P\)/i.test(line) });
      continue;
    }

    if (!mode) {
      const named = /^(.+?)\s*[:=]\s*(\d+(?:[.,]\d+)*\s*(?:rb)?)$/i.exec(line);
      if (named) {
        const name = cleanName(named[1].replace(/\s+P$/i, ''));
        if (name) addPlayer(name, 'K', parseAmt(named[2]), { p: /\sP$|\(P\)/i.test(named[1]) });
        continue;
      }
    }

    if (/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(line) && !/\d/.test(line)) {
      currentName = line.trim();
    }
  }
  return players.filter((p) => p.K > 0 || p.B > 0);
}

module.exports = { parseMessage, parseCommand, parseBet, parseListText, normalizeText };
