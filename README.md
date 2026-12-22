# Telegram UBot — K/B Betting Userbot (local SQLite)

Node.js/CommonJS + GramJS (MTProto user session) + local SQLite (`better-sqlite3`) bot replicating the K/B list, recap, alias, access, roll/sticker and broadcast command set from `telegram_ubot_replication_spec.md`.

No remote database. Data lives in `data/userbot.db` (WAL, foreign keys, busy timeout), with versioned migrations, pre-migration backups, and manual backup/restore scripts.

## Quick start

Requirements: Node.js 20+.

```bash
npm install
cp .env.example .env        # fill TG_API_ID, TG_API_HASH, TG_OWNER_ID
npm run login               # interactive Telegram login -> prints/writes session to data/session.txt
# copy the session string into TG_SESSION=... in .env (never commit .env or data/session.txt)
npm run db:migrate
npm test
npm start
```

The bot only acts in authorized groups. An owner sends `.addakses` in a group, then `.on` to open a round. Owners are configured via `TG_OWNER_ID` (comma-separated allowed; `OWNER_ID` also accepted). Permissions can be overridden per command with `PERMISSION_MATRIX_JSON`, e.g. `{"fee":"user"}`.

## Commands (short form)

Control: `.on .off .stop .status .autors on|off .ping .id .tutor`

Betting: `K5 B10 5K 10B` (also `K5RB`), `.list .rk .rs .undo/.undors .ck .cb .ok .perak .nonperak .batalr .lanjutr`, `.sk N .sb N` (reply), `ball kall`, `.h NAME`, `.pindah` (reply), `.tambah N .kurangi N` (reply, betting), `.c .cr .ht .p .addp .tf .cc` (reply where noted).

Recap/balance: `/rekapwin FEE K 2-0` (reply to list), `/tambah N /kurangi N /lunas` (reply, LW balances), `.depo N` (reply), `.wd`, `.defrkpw 5.5`, `.rkpw`, `.fee K|B`, `.hasilfee`, `.resetfee`.

Aliases/OWN: `.sv NAME` (reply), `.svall .unsvall .unsv .svlist .svdel/.delsv .delallsv .svsync .kontaklist [NAME]`, `.svown .unsvown .svdelown .svdelownall .tagu .tags`.

Access: `.addakses .delakses .akses .unakses .lockuser .lockuserlist .onlock .offlock`

Roll: `.k` (reply to roll request), `.sets m1|m2|m3` (reply to sticker), `.rsets`, `.m1`, `.angkaulang`

Broadcast: `.bc MESSAGE`, `.addbl [CHAT_ID]`, `.delbl [CHAT_ID]`

Exact formats, permissions, dependencies, and unresolved reference questions are tabulated in `FEATURE_MATRIX.md` (regenerate with `npm run docs:matrix`).

## Operating notes

- Money is stored as integer minor units (1 rupiah = 100 minor). Fees are basis points (5.5% = 550). No floating-point money math.
- Events are serialized and de-duplicated via `processed_messages`; mutating commands run in SQLite transactions and write `audit_logs`.
- Broadcast is queued in `broadcast_jobs`/`broadcast_targets`, resumable after restart, with configurable delay and FloodWait-aware retries. It never tries to bypass Telegram limits.
- Secrets: keep `.env`, `data/session.txt`, and `data/*.db` out of source control (see `.gitignore`). The bot never logs session strings.

## Scripts

```bash
npm start          # run the bot
npm run login      # create/refresh StringSession -> data/session.txt
npm test           # node:test suites under tests/
npm run db:migrate # apply pending migrations (backs up first)
npm run db:backup  # VACUUM INTO data/backups/userbot-<timestamp>.db
npm run db:restore -- data/backups/userbot-....db
npm run docs:matrix # regenerate FEATURE_MATRIX.md
```

## Linux VPS deployment

```bash
git clone <repo> ubot && cd ubot
npm ci --omit=dev
cp .env.example .env   # set TG_API_ID/TG_API_HASH/TG_OWNER_ID/TG_SESSION
npm run db:migrate
# example systemd unit:
cat > /etc/systemd/system/ubot.service <<'EOF'
[Unit]
Description=Telegram UBot
After=network-online.target
Wants=network-online.target

[Service]
WorkingDirectory=/opt/ubot
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable --now ubot
journalctl -u ubot -f
```

Place the checkout at the `WorkingDirectory` and keep `data/` writable by the service user. Back up `data/userbot.db` (or use `npm run db:backup`) before upgrades.

## Project layout

```text
src/core/        GramJS adapter, event dispatch, parser, permissions
src/commands/    thin command handlers grouped by domain
src/services/    betting / balance / recap / alias / access / roll / broadcast logic
src/database/    connection, migrator, migrations, repositories (parameterized SQL)
src/utils/       money (integer arithmetic), formatter, validators, logger
scripts/         login, migrate, backup, restore, feature-matrix generator
tests/           node:test suites
```

## Known reference gaps

The original bot's exact behavior is not fully specified for: recap/fee rounding, pin-balance semantics, implicit target selection for several reply commands, dice/M-round flow, and exact `.list` layout. Current defaults are documented per command in `FEATURE_MATRIX.md` (`Unresolved questions`). Send real input/output samples from the reference bot to lock those behaviors in; do not assume exact equivalence until verified.
