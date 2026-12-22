'use strict';

const SETTING_COLUMNS = new Set([
  'bot_enabled', 'autors', 'lock_enabled', 'unit_multiplier', 'default_fee_bps', 'roll_paused'
]);
const ROUND_COLUMNS = new Set(['status', 'k_closed', 'b_closed', 'unit_multiplier']);
const BALANCE_COLUMNS = new Set(['lw_balance', 'pin_balance', 'p_status']);
const ROLL_COLUMNS = new Set(['m1', 'm2', 'm3', 'state', 'last_number', 'last_file_id']);

function assignPatch(prefix, allowed, patch) {
  const parts = [];
  const values = [];
  for (const [key, value] of Object.entries(patch || {})) {
    if (!allowed.has(key)) continue;
    parts.push(`${prefix}${key} = ?`);
    values.push(value);
  }
  return { parts, values };
}

function createRepositories(db) {
  const getGroup = db.prepare('SELECT * FROM groups WHERE id = ?');
  const getSettings = db.prepare('SELECT * FROM group_settings WHERE group_id = ?');
  const getOpenRound = db.prepare("SELECT * FROM betting_rounds WHERE group_id = ? AND status = 'open'");
  const getRoundById = db.prepare('SELECT * FROM betting_rounds WHERE id = ?');
  const getUser = db.prepare('SELECT * FROM users WHERE id = ?');
  const getEntry = db.prepare('SELECT * FROM betting_entries WHERE round_id = ? AND user_id = ? AND side = ?');
  const getEntries = db.prepare('SELECT * FROM betting_entries WHERE round_id = ? ORDER BY side, id');
  const getEntriesForUser = db.prepare('SELECT * FROM betting_entries WHERE round_id = ? AND user_id = ? ORDER BY side');
  const getAlias = db.prepare('SELECT * FROM aliases WHERE group_id = ? AND user_id = ?');
  const getBalance = db.prepare('SELECT * FROM player_balances WHERE group_id = ? AND user_id = ?');
  const getPermission = db.prepare('SELECT * FROM permissions WHERE group_id = ? AND user_id = ?');
  const getOwn = db.prepare('SELECT * FROM own_accounts WHERE group_id = ? AND user_id = ?');
  const getRoll = db.prepare('SELECT * FROM roll_settings WHERE group_id = ?');
  const getBlacklist = db.prepare('SELECT * FROM broadcast_blacklist WHERE chat_id = ?');
  const getLocked = db.prepare('SELECT * FROM locked_users WHERE group_id = ? AND user_id = ?');

  function ensureGroup({ chatId, title = null, type = 'group' }) {
    const run = db.transaction(() => {
      db.prepare(`
        INSERT INTO groups (id, title, type) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = COALESCE(excluded.title, groups.title), type = excluded.type, updated_at = datetime('now')
      `).run(chatId, title, type);
      db.prepare('INSERT OR IGNORE INTO group_settings (group_id) VALUES (?)').run(chatId);
      db.prepare('INSERT OR IGNORE INTO roll_settings (group_id) VALUES (?)').run(chatId);
    });
    run();
    return getGroup.get(chatId);
  }

  function updateSettings(groupId, patch) {
    const { parts, values } = assignPatch('', SETTING_COLUMNS, patch);
    if (!parts.length) return getSettings.get(groupId);
    parts.push("updated_at = datetime('now')");
    db.prepare(`UPDATE group_settings SET ${parts.join(', ')} WHERE group_id = ?`).run(...values, groupId);
    return getSettings.get(groupId);
  }

  function setGroupAuthorized(groupId, authorized) {
    db.prepare("UPDATE groups SET authorized = ?, updated_at = datetime('now') WHERE id = ?").run(authorized ? 1 : 0, groupId);
    return getGroup.get(groupId);
  }

  function upsertUser({ id, username = null, firstName = null, lastName = null }) {
    if (!Number.isSafeInteger(id)) throw new Error('ID pengguna tidak valid');
    db.prepare(`
      INSERT INTO users (id, username, first_name, last_name) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username = COALESCE(excluded.username, users.username),
        first_name = COALESCE(excluded.first_name, users.first_name),
        last_name = COALESCE(excluded.last_name, users.last_name),
        updated_at = datetime('now')
    `).run(id, username, firstName, lastName);
    return getUser.get(id);
  }

  function setPermission(groupId, userId, role) {
    db.prepare(`
      INSERT INTO permissions (group_id, user_id, role) VALUES (?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET role = excluded.role
    `).run(groupId, userId, role);
    return getPermission.get(groupId, userId);
  }

  function nextRoundNo(groupId) {
    const row = db.prepare('SELECT COALESCE(MAX(round_no), 0) + 1 AS next FROM betting_rounds WHERE group_id = ?').get(groupId);
    return row.next;
  }

  function createRound(groupId, unitMultiplier) {
    const roundNo = nextRoundNo(groupId);
    const info = db.prepare('INSERT INTO betting_rounds (group_id, round_no, unit_multiplier) VALUES (?, ?, ?)')
      .run(groupId, roundNo, unitMultiplier);
    return getRoundById.get(info.lastInsertRowid);
  }

  function updateRound(roundId, patch) {
    const { parts, values } = assignPatch('', ROUND_COLUMNS, patch);
    if (!parts.length) return getRoundById.get(roundId);
    parts.push("updated_at = datetime('now')");
    db.prepare(`UPDATE betting_rounds SET ${parts.join(', ')} WHERE id = ?`).run(...values, roundId);
    return getRoundById.get(roundId);
  }

  function upsertEntry({ roundId, groupId, userId, side, amount }) {
    db.prepare(`
      INSERT INTO betting_entries (round_id, group_id, user_id, side, amount) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(round_id, user_id, side) DO UPDATE SET amount = excluded.amount, updated_at = datetime('now')
    `).run(roundId, groupId, userId, side, amount);
    return getEntry.get(roundId, userId, side);
  }

  function addToEntry({ roundId, groupId, userId, side, delta }) {
    const current = getEntry.get(roundId, userId, side);
    const next = (current ? current.amount : 0) + delta;
    if (next < 0) throw new Error('Jumlah tidak boleh negatif');
    if (next === 0) {
      db.prepare('DELETE FROM betting_entries WHERE round_id = ? AND user_id = ? AND side = ?').run(roundId, userId, side);
      return null;
    }
    return upsertEntry({ roundId, groupId, userId, side, amount: next });
  }

  function deleteEntriesForUser(roundId, userId) {
    return db.prepare('DELETE FROM betting_entries WHERE round_id = ? AND user_id = ?').run(roundId, userId).changes;
  }

  function deleteAllEntries(roundId) {
    return db.prepare('DELETE FROM betting_entries WHERE round_id = ?').run(roundId).changes;
  }

  function ensureBalance(groupId, userId) {
    db.prepare('INSERT OR IGNORE INTO player_balances (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
    return getBalance.get(groupId, userId);
  }

  function updateBalance(groupId, userId, patch) {
    ensureBalance(groupId, userId);
    const { parts, values } = assignPatch('', BALANCE_COLUMNS, patch);
    if (!parts.length) return getBalance.get(groupId, userId);
    parts.push("updated_at = datetime('now')");
    db.prepare(`UPDATE player_balances SET ${parts.join(', ')} WHERE group_id = ? AND user_id = ?`).run(...values, groupId, userId);
    return getBalance.get(groupId, userId);
  }

  function listBalances(groupId) {
    return db.prepare(`
      SELECT pb.*, u.first_name, u.username, a.alias
      FROM player_balances pb
      JOIN users u ON u.id = pb.user_id
      LEFT JOIN aliases a ON a.group_id = pb.group_id AND a.user_id = pb.user_id
      WHERE pb.group_id = ? ORDER BY COALESCE(a.alias, u.first_name, CAST(pb.user_id AS TEXT)) COLLATE NOCASE
    `).all(groupId);
  }

  function addTransaction({ groupId, userId, type, amount, balanceAfter, refType = null, refId = null }) {
    const info = db.prepare(`
      INSERT INTO transactions (group_id, user_id, type, amount, balance_after, ref_type, ref_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(groupId, userId, type, amount, balanceAfter, refType, refId);
    return info.lastInsertRowid;
  }

  function setAlias(groupId, userId, alias) {
    const run = db.transaction(() => {
      const owner = db.prepare('SELECT * FROM aliases WHERE group_id = ? AND alias = ? COLLATE NOCASE').get(groupId, alias);
      if (owner && owner.user_id !== userId) throw new Error(`Alias "${alias}" sudah dimiliki pengguna lain`);
      db.prepare(`
        INSERT INTO aliases (group_id, user_id, alias) VALUES (?, ?, ?)
        ON CONFLICT(group_id, user_id) DO UPDATE SET alias = excluded.alias, updated_at = datetime('now')
      `).run(groupId, userId, alias);
    });
    run();
    return getAlias.get(groupId, userId);
  }

  function findUserByName(groupId, name) {
    const normalized = String(name || '').trim();
    if (!normalized) return null;
    const alias = db.prepare('SELECT user_id FROM aliases WHERE group_id = ? AND alias = ? COLLATE NOCASE').get(groupId, normalized);
    if (alias) return alias.user_id;
    const user = db.prepare(`
      SELECT id FROM users
      WHERE id IN (
        SELECT user_id FROM aliases WHERE group_id = ?
        UNION SELECT user_id FROM player_balances WHERE group_id = ?
        UNION SELECT user_id FROM betting_entries WHERE group_id = ?
      ) AND (first_name = ? COLLATE NOCASE OR username = ? COLLATE NOCASE)
      LIMIT 1
    `).get(groupId, groupId, groupId, normalized, normalized);
    return user ? user.id : null;
  }

  function listAliases(groupId) {
    return db.prepare(`
      SELECT a.*, u.first_name, u.username,
        CASE WHEN o.user_id IS NULL THEN 0 ELSE 1 END AS is_own
      FROM aliases a JOIN users u ON u.id = a.user_id
      LEFT JOIN own_accounts o ON o.group_id = a.group_id AND o.user_id = a.user_id
      WHERE a.group_id = ? ORDER BY a.alias COLLATE NOCASE
    `).all(groupId);
  }

  function deleteAlias(groupId, userId) {
    return db.prepare('DELETE FROM aliases WHERE group_id = ? AND user_id = ?').run(groupId, userId).changes;
  }

  function deleteAllAliases(groupId, exceptOwn) {
    if (exceptOwn) {
      return db.prepare(`
        DELETE FROM aliases WHERE group_id = ?
          AND user_id NOT IN (SELECT user_id FROM own_accounts WHERE group_id = ?)
      `).run(groupId, groupId).changes;
    }
    return db.prepare('DELETE FROM aliases WHERE group_id = ?').run(groupId).changes;
  }

  function normalizeAliases(groupId) {
    const rows = db.prepare('SELECT id, alias FROM aliases WHERE group_id = ?').all(groupId);
    let changed = 0;
    const run = db.transaction(() => {
      for (const row of rows) {
        const normalized = row.alias.trim().replace(/\s+/g, ' ');
        if (normalized !== row.alias) {
          db.prepare('UPDATE aliases SET alias = ?, updated_at = datetime(\'now\') WHERE id = ?').run(normalized, row.id);
          changed += 1;
        }
      }
    });
    run();
    return changed;
  }

  function upsertContact(groupId, userId, data = {}) {
    db.prepare(`
      INSERT INTO contacts (group_id, user_id, first_name, last_name, username, phone, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET
        first_name = COALESCE(excluded.first_name, contacts.first_name),
        last_name = COALESCE(excluded.last_name, contacts.last_name),
        username = COALESCE(excluded.username, contacts.username),
        phone = COALESCE(excluded.phone, contacts.phone),
        source = excluded.source,
        updated_at = datetime('now')
    `).run(groupId, userId, data.firstName || null, data.lastName || null, data.username || null, data.phone || null, data.source || 'telegram');
    return db.prepare('SELECT * FROM contacts WHERE group_id = ? AND user_id = ?').get(groupId, userId);
  }

  function listContacts(groupId, name) {
    if (name) {
      return db.prepare(`
        SELECT c.*, u.first_name AS user_first_name, u.username AS user_username, a.alias
        FROM contacts c JOIN users u ON u.id = c.user_id
        LEFT JOIN aliases a ON a.group_id = c.group_id AND a.user_id = c.user_id
        WHERE c.group_id = ? AND (a.alias = ? COLLATE NOCASE OR u.first_name = ? COLLATE NOCASE OR u.username = ? COLLATE NOCASE)
      `).all(groupId, name, name, name);
    }
    return db.prepare('SELECT * FROM contacts WHERE group_id = ? ORDER BY updated_at DESC').all(groupId);
  }

  function addOwn(groupId, userId, note = null) {
    db.prepare('INSERT OR IGNORE INTO own_accounts (group_id, user_id, note) VALUES (?, ?, ?)').run(groupId, userId, note);
    return getOwn.get(groupId, userId);
  }

  function removeOwn(groupId, userId) {
    return db.prepare('DELETE FROM own_accounts WHERE group_id = ? AND user_id = ?').run(groupId, userId).changes;
  }

  function removeAllOwn(groupId) {
    return db.prepare('DELETE FROM own_accounts WHERE group_id = ?').run(groupId).changes;
  }

  function listOwn(groupId) {
    return db.prepare(`
      SELECT o.*, u.first_name, u.username, a.alias FROM own_accounts o
      JOIN users u ON u.id = o.user_id
      LEFT JOIN aliases a ON a.group_id = o.group_id AND a.user_id = o.user_id
      WHERE o.group_id = ? ORDER BY o.created_at
    `).all(groupId);
  }

  function addFee({ groupId, roundId, side, gross, fee, net, feeBps }) {
    const info = db.prepare('INSERT INTO fee_records (group_id, round_id, side, gross, fee, net, fee_bps) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(groupId, roundId, side, gross, fee, net, feeBps);
    return info.lastInsertRowid;
  }

  function sumFees(groupId, roundId) {
    return db.prepare('SELECT COALESCE(SUM(fee), 0) AS total FROM fee_records WHERE group_id = ? AND (? IS NULL OR round_id = ?)')
      .get(groupId, roundId, roundId).total;
  }

  function listFees(groupId, roundId) {
    return db.prepare('SELECT * FROM fee_records WHERE group_id = ? AND (? IS NULL OR round_id = ?) ORDER BY id')
      .all(groupId, roundId, roundId);
  }

  function resetFees(groupId, roundId) {
    return db.prepare('DELETE FROM fee_records WHERE group_id = ? AND (? IS NULL OR round_id = ?)')
      .run(groupId, roundId, roundId).changes;
  }

  function updateRollSettings(groupId, patch) {
    const { parts, values } = assignPatch('', ROLL_COLUMNS, patch);
    if (!parts.length) return getRoll.get(groupId);
    parts.push("updated_at = datetime('now')");
    db.prepare(`UPDATE roll_settings SET ${parts.join(', ')} WHERE group_id = ?`).run(...values, groupId);
    return getRoll.get(groupId);
  }

  function addRollRequest({ groupId, roundId = null, requesterUserId = null, sourceMessageId = null, number = null }) {
    const info = db.prepare(`
      INSERT INTO roll_requests (group_id, round_id, requester_user_id, source_message_id, number)
      VALUES (?, ?, ?, ?, ?)
    `).run(groupId, roundId, requesterUserId, sourceMessageId, number);
    return db.prepare('SELECT * FROM roll_requests WHERE id = ?').get(info.lastInsertRowid);
  }

  function latestRollRequest(groupId) {
    return db.prepare("SELECT * FROM roll_requests WHERE group_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(groupId);
  }

  function confirmRollRequest(id, number) {
    db.prepare("UPDATE roll_requests SET number = ?, status = 'confirmed' WHERE id = ?").run(number, id);
    return db.prepare('SELECT * FROM roll_requests WHERE id = ?').get(id);
  }

  function createBroadcastJob({ groupId, text, parseMode, delayMs, createdBy, targets }) {
    const run = db.transaction(() => {
      const info = db.prepare('INSERT INTO broadcast_jobs (group_id, message_text, parse_mode, delay_ms, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(groupId, text, parseMode || null, delayMs, createdBy);
      const jobId = info.lastInsertRowid;
      const insertTarget = db.prepare('INSERT OR IGNORE INTO broadcast_targets (job_id, chat_id) VALUES (?, ?)');
      for (const chatId of targets) insertTarget.run(jobId, chatId);
      return jobId;
    });
    return run();
  }

  function claimBroadcastJob() {
    const run = db.transaction(() => {
      const job = db.prepare("SELECT * FROM broadcast_jobs WHERE status = 'queued' ORDER BY id LIMIT 1").get();
      if (!job) return null;
      db.prepare("UPDATE broadcast_jobs SET status = 'running', started_at = datetime('now') WHERE id = ?").run(job.id);
      return job;
    });
    return run();
  }

  function listBroadcastTargets(jobId, status = 'pending') {
    return db.prepare('SELECT * FROM broadcast_targets WHERE job_id = ? AND status = ? ORDER BY id').all(jobId, status);
  }

  function markBroadcastTarget(id, status, error = null) {
    db.prepare(`
      UPDATE broadcast_targets SET status = ?, error = ?, attempts = attempts + 1,
        sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END
      WHERE id = ?
    `).run(status, error, status, id);
  }

  function finishBroadcastJob(jobId, status) {
    db.prepare("UPDATE broadcast_jobs SET status = ?, finished_at = datetime('now') WHERE id = ?").run(status, jobId);
  }

  function addBlacklist(chatId, reason = null) {
    db.prepare('INSERT INTO broadcast_blacklist (chat_id, reason) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET reason = excluded.reason')
      .run(chatId, reason);
  }

  function removeBlacklist(chatId) {
    return db.prepare('DELETE FROM broadcast_blacklist WHERE chat_id = ?').run(chatId).changes;
  }

  function audit(groupId, userId, action, details = null) {
    db.prepare('INSERT INTO audit_logs (group_id, user_id, action, details) VALUES (?, ?, ?, ?)')
      .run(groupId, userId, action, details == null ? null : String(details));
  }

  function markProcessed(chatId, messageId) {
    return db.prepare('INSERT OR IGNORE INTO processed_messages (chat_id, message_id) VALUES (?, ?)')
      .run(chatId, messageId).changes === 1;
  }

  function addSnapshot(roundId, groupId, payload) {
    db.prepare('INSERT INTO round_snapshots (round_id, group_id, payload) VALUES (?, ?, ?)').run(roundId, groupId, payload);
  }

  function popSnapshot(groupId, roundId) {
    const row = db.prepare('SELECT * FROM round_snapshots WHERE group_id = ? AND round_id = ? ORDER BY id DESC LIMIT 1').get(groupId, roundId);
    if (!row) return null;
    db.prepare('DELETE FROM round_snapshots WHERE id = ?').run(row.id);
    return JSON.parse(row.payload);
  }

  function lockUser(groupId, userId) {
    db.prepare('INSERT OR IGNORE INTO locked_users (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
    return getLocked.get(groupId, userId);
  }

  function unlockUser(groupId, userId) {
    return db.prepare('DELETE FROM locked_users WHERE group_id = ? AND user_id = ?').run(groupId, userId).changes;
  }

  function listLocked(groupId) {
    return db.prepare(`
      SELECT l.*, u.first_name, u.username, a.alias FROM locked_users l
      JOIN users u ON u.id = l.user_id
      LEFT JOIN aliases a ON a.group_id = l.group_id AND a.user_id = l.user_id
      WHERE l.group_id = ? ORDER BY l.created_at
    `).all(groupId);
  }

  function listAuthorizedGroups() {
    return db.prepare('SELECT * FROM groups WHERE authorized = 1 ORDER BY id').all();
  }

  return {
    db,
    groups: { ensureGroup, getGroup: (id) => getGroup.get(id), updateSettings, setGroupAuthorized, listAuthorizedGroups },
    settings: { get: (groupId) => getSettings.get(groupId), update: updateSettings },
    users: { upsert: upsertUser, get: (id) => getUser.get(id) },
    permissions: { set: setPermission, get: (groupId, userId) => getPermission.get(groupId, userId), remove: (groupId, userId) => db.prepare('DELETE FROM permissions WHERE group_id = ? AND user_id = ?').run(groupId, userId).changes, list: (groupId) => db.prepare('SELECT p.*, u.first_name, u.username FROM permissions p JOIN users u ON u.id = p.user_id WHERE p.group_id = ? ORDER BY p.id').all(groupId) },
    rounds: { getOpen: (groupId) => getOpenRound.get(groupId), getById: (id) => getRoundById.get(id), create: createRound, update: updateRound, nextNo: nextRoundNo, reset: (groupId) => db.prepare("DELETE FROM betting_rounds WHERE group_id = ?").run(groupId).changes },
    entries: { get: (roundId, userId, side) => getEntry.get(roundId, userId, side), list: (roundId) => getEntries.all(roundId), listForUser: (roundId, userId) => getEntriesForUser.all(roundId, userId), upsert: upsertEntry, addTo: addToEntry, deleteForUser: deleteEntriesForUser, deleteAll: deleteAllEntries },
    balances: { ensure: ensureBalance, get: (groupId, userId) => getBalance.get(groupId, userId), update: updateBalance, list: listBalances },
    transactions: { add: addTransaction, listForUser: (groupId, userId, limit = 50) => db.prepare('SELECT * FROM transactions WHERE group_id = ? AND user_id = ? ORDER BY id DESC LIMIT ?').all(groupId, userId, limit) },
    transfers: {
      create: ({ groupId, roundId, userId, fromSide, toSide, amount }) => {
        const info = db.prepare('INSERT INTO pending_transfers (group_id, round_id, user_id, from_side, to_side, amount) VALUES (?, ?, ?, ?, ?, ?)').run(groupId, roundId, userId, fromSide, toSide, amount);
        return info.lastInsertRowid;
      },
      listPending: (groupId) => db.prepare("SELECT * FROM pending_transfers WHERE group_id = ? AND status = 'pending' ORDER BY id").all(groupId),
      listPendingForUser: (groupId, userId) => db.prepare("SELECT * FROM pending_transfers WHERE group_id = ? AND user_id = ? AND status = 'pending' ORDER BY id").all(groupId, userId),
      summary: (groupId, roundId) => db.prepare("SELECT user_id, status, SUM(amount) AS total FROM pending_transfers WHERE group_id = ? AND round_id = ? AND status IN ('pending', 'confirmed') GROUP BY user_id, status ORDER BY status DESC, user_id").all(groupId, roundId),
      resolve: (id, status) => db.prepare("UPDATE pending_transfers SET status = ?, resolved_at = datetime('now') WHERE id = ?").run(status, id),
      cancelAll: (groupId) => db.prepare("UPDATE pending_transfers SET status = 'cancelled', resolved_at = datetime('now') WHERE group_id = ? AND status = 'pending'").run(groupId).changes
    },
    aliases: { set: setAlias, get: (groupId, userId) => getAlias.get(groupId, userId), findByUser: (groupId, userId) => getAlias.get(groupId, userId), findUserByName, list: listAliases, delete: deleteAlias, deleteAll: deleteAllAliases, normalize: normalizeAliases },
    contacts: { upsert: upsertContact, list: listContacts },
    own: { add: addOwn, remove: removeOwn, removeAll: removeAllOwn, list: listOwn, get: (groupId, userId) => getOwn.get(groupId, userId) },
    fees: { add: addFee, sum: sumFees, list: listFees, reset: resetFees },
    roll: { get: (groupId) => getRoll.get(groupId), update: updateRollSettings, addRequest: addRollRequest, latestRequest: latestRollRequest, confirmRequest: confirmRollRequest },
    broadcast: { createJob: createBroadcastJob, claimJob: claimBroadcastJob, targets: listBroadcastTargets, markTarget: markBroadcastTarget, finishJob: finishBroadcastJob, addBlacklist, removeBlacklist, isBlacklisted: (chatId) => Boolean(getBlacklist.get(chatId)), listBlacklist: () => db.prepare('SELECT * FROM broadcast_blacklist ORDER BY chat_id').all() },
    audit,
    processed: { mark: markProcessed },
    snapshots: { add: addSnapshot, pop: popSnapshot },
    locks: { lock: lockUser, unlock: unlockUser, list: listLocked, isLocked: (groupId, userId) => Boolean(getLocked.get(groupId, userId)) },
    recapStates: {
      get: (groupId, adminKey) => db.prepare('SELECT * FROM recap_states WHERE group_id = ? AND admin_key = ?').get(groupId, adminKey) || null,
      reset: (groupId) => db.prepare('DELETE FROM recap_states WHERE group_id = ?').run(groupId).changes,
      upsert: ({ groupId, adminKey, adminLabel, browser, device, gameData, saldo, hutang }) => {
        db.prepare(`
          INSERT INTO recap_states (group_id, admin_key, admin_label, browser, device, game_data, saldo, hutang, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(group_id, admin_key) DO UPDATE SET
            admin_label = excluded.admin_label,
            browser = COALESCE(excluded.browser, recap_states.browser),
            device = COALESCE(excluded.device, recap_states.device),
            game_data = excluded.game_data,
            saldo = excluded.saldo,
            hutang = excluded.hutang,
            updated_at = datetime('now')
        `).run(groupId, adminKey, adminLabel, browser ?? null, device ?? null, JSON.stringify(gameData), JSON.stringify(saldo), JSON.stringify(hutang));
        return db.prepare('SELECT * FROM recap_states WHERE group_id = ? AND admin_key = ?').get(groupId, adminKey);
      }
    }
  };
}

module.exports = { createRepositories };
