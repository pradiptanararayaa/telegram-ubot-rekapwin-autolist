'use strict';

const initial = {
  version: 1,
  name: 'initial',
  up(db) {
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT,
        first_name TEXT,
        last_name TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE groups (
        id INTEGER PRIMARY KEY,
        title TEXT,
        type TEXT NOT NULL DEFAULT 'group',
        authorized INTEGER NOT NULL DEFAULT 0 CHECK (authorized IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE group_settings (
        group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
        bot_enabled INTEGER NOT NULL DEFAULT 0 CHECK (bot_enabled IN (0, 1)),
        autors INTEGER NOT NULL DEFAULT 0 CHECK (autors IN (0, 1)),
        lock_enabled INTEGER NOT NULL DEFAULT 0 CHECK (lock_enabled IN (0, 1)),
        unit_multiplier INTEGER NOT NULL DEFAULT 1000 CHECK (unit_multiplier IN (1, 1000)),
        default_fee_bps INTEGER NOT NULL DEFAULT 550 CHECK (default_fee_bps >= 0 AND default_fee_bps <= 10000),
        roll_paused INTEGER NOT NULL DEFAULT 0 CHECK (roll_paused IN (0, 1)),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE permissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (group_id, user_id)
      );

      CREATE INDEX idx_permissions_user ON permissions(user_id);

      CREATE TABLE betting_rounds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        round_no INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'stopped')),
        k_closed INTEGER NOT NULL DEFAULT 0 CHECK (k_closed IN (0, 1)),
        b_closed INTEGER NOT NULL DEFAULT 0 CHECK (b_closed IN (0, 1)),
        unit_multiplier INTEGER NOT NULL DEFAULT 1000 CHECK (unit_multiplier IN (1, 1000)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (group_id, round_no)
      );

      CREATE UNIQUE INDEX ux_betting_rounds_open
        ON betting_rounds(group_id)
        WHERE status = 'open';

      CREATE TABLE betting_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        round_id INTEGER NOT NULL REFERENCES betting_rounds(id) ON DELETE CASCADE,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        side TEXT NOT NULL CHECK (side IN ('K', 'B')),
        amount INTEGER NOT NULL CHECK (amount >= 0),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (round_id, user_id, side)
      );

      CREATE INDEX idx_entries_group_round ON betting_entries(group_id, round_id);
      CREATE INDEX idx_entries_user ON betting_entries(user_id);

      CREATE TABLE player_balances (
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lw_balance INTEGER NOT NULL DEFAULT 0,
        pin_balance INTEGER NOT NULL DEFAULT 0,
        p_status INTEGER NOT NULL DEFAULT 0 CHECK (p_status IN (0, 1)),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        amount INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        ref_type TEXT,
        ref_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_transactions_group_user ON transactions(group_id, user_id, id DESC);

      CREATE TABLE pending_transfers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        round_id INTEGER NOT NULL REFERENCES betting_rounds(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        from_side TEXT NOT NULL CHECK (from_side IN ('K', 'B')),
        to_side TEXT NOT NULL CHECK (to_side IN ('K', 'B')),
        amount INTEGER NOT NULL CHECK (amount >= 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        resolved_at TEXT
      );

      CREATE INDEX idx_pending_transfers_group ON pending_transfers(group_id, status);

      CREATE TABLE aliases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        alias TEXT NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (group_id, user_id),
        UNIQUE (group_id, alias COLLATE NOCASE)
      );

      CREATE TABLE contacts (
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        first_name TEXT,
        last_name TEXT,
        username TEXT,
        phone TEXT,
        source TEXT NOT NULL DEFAULT 'telegram',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE own_accounts (
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        note TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE fee_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        round_id INTEGER REFERENCES betting_rounds(id) ON DELETE SET NULL,
        side TEXT NOT NULL CHECK (side IN ('K', 'B')),
        gross INTEGER NOT NULL,
        fee INTEGER NOT NULL,
        net INTEGER NOT NULL,
        fee_bps INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE roll_settings (
        group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
        m1 TEXT,
        m2 TEXT,
        m3 TEXT,
        state TEXT NOT NULL DEFAULT 'idle',
        last_number INTEGER CHECK (last_number IS NULL OR (last_number >= 1 AND last_number <= 6)),
        last_file_id TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE roll_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        round_id INTEGER REFERENCES betting_rounds(id) ON DELETE SET NULL,
        requester_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        source_message_id INTEGER,
        number INTEGER CHECK (number IS NULL OR (number >= 1 AND number <= 6)),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE broadcast_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        message_text TEXT NOT NULL,
        parse_mode TEXT,
        delay_ms INTEGER NOT NULL DEFAULT 2000,
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
        created_by INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        started_at TEXT,
        finished_at TEXT
      );

      CREATE TABLE broadcast_targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER NOT NULL REFERENCES broadcast_jobs(id) ON DELETE CASCADE,
        chat_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT,
        UNIQUE (job_id, chat_id)
      );

      CREATE INDEX idx_broadcast_targets_job ON broadcast_targets(job_id, status);

      CREATE TABLE broadcast_blacklist (
        chat_id INTEGER PRIMARY KEY,
        reason TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER,
        user_id INTEGER,
        action TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_audit_group_created ON audit_logs(group_id, created_at DESC);

      CREATE TABLE processed_messages (
        chat_id INTEGER NOT NULL,
        message_id INTEGER NOT NULL,
        processed_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (chat_id, message_id)
      );

      CREATE TABLE round_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        round_id INTEGER NOT NULL REFERENCES betting_rounds(id) ON DELETE CASCADE,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE locked_users (
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, user_id)
      );
    `);
  }
};

module.exports = [initial, {
  version: 2,
  name: 'recap_states',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recap_states (
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        admin_key TEXT NOT NULL,
        admin_label TEXT NOT NULL,
        browser TEXT,
        device TEXT,
        game_data TEXT NOT NULL DEFAULT '[]',
        saldo TEXT NOT NULL DEFAULT '{}',
        hutang TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (group_id, admin_key)
      );
    `);
  }
}];
