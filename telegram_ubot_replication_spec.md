# Telegram Userbot (UBot) Replication --- Project Specification

## Mission

Act as a senior Node.js engineer and Telegram MTProto developer. Build a
functional Telegram Userbot that reproduces the command set and
workflows described below.

This is a feature-replication project, not a mockup. Do not create
commands that merely return placeholder messages. Implement each
feature, validate its behavior, and document any ambiguity instead of
inventing business rules.

Use the reference command list as the initial specification. The exact
behavior of some commands is not fully described, so request examples of
input and expected output when necessary.

## 1. Technical requirements

-   Runtime: Node.js.
-   Language/module system: JavaScript, CommonJS.
-   Telegram integration: GramJS (`telegram`) using MTProto user
    sessions.
-   Database: **SQLite local database only**.
-   Recommended SQLite library: `better-sqlite3`.
-   Database file: `data/userbot.db`.
-   No MySQL, PostgreSQL, Supabase, MongoDB, or remote database
    services.
-   Use environment variables for Telegram API credentials and other
    secrets.
-   Keep the code modular and maintainable.

The SQLite database is the permanent production database, not just a
development option.

### SQLite requirements

-   Enable WAL journal mode, foreign keys, and a suitable busy timeout.
-   Use prepared statements and parameterized queries.
-   Use transactions for operations that modify related records.
-   Add indexes and foreign-key constraints where appropriate.
-   Use integer values for money and betting amounts; avoid
    floating-point arithmetic.
-   Initialize the database safely on first run.
-   Never overwrite or recreate an existing database on application
    startup.
-   Implement versioned migrations.
-   Back up the database before migrations and provide backup/restore
    utilities.
-   Ensure data survives application restarts, VPS restarts, and session
    reconnections.

Suggested storage layout:

``` text
data/
  userbot.db
  backups/
  migrations/
```

The application should work without any external database connection.
Telegram connectivity is still required for Telegram operations.

## 2. Functional scope and command reference

Implement the following commands. Preserve the exact command names and
syntax unless a documented Telegram limitation requires otherwise.

### A. Bot control

  Command            Intended behavior
  ------------------ ------------------------------------------
  `.on`              Start a round and begin recording bets
  `.off`             Disable the bot in the current group
  `.stop`            Stop bot operations in the current group
  `.status`          Display current group bot status
  `.autors on/off`   Enable or disable automatic pin reset
  `.ping`            Check response time
  `.id`              Display relevant Telegram IDs
  `.tutor`           Display complete command documentation

### B. List and round management

  Command               Intended behavior
  --------------------- --------------------------------------------
  `.list`               Display the current K/B betting list
  `.rs`                 Reset the current list
  `.undo` / `.undors`   Restore the previous list state
  `.rk`                 Calculate K total, B total, and difference
  `.ck`                 Close K betting
  `.cb`                 Close B betting
  `.ok`                 Reopen both sides
  `.perak`              Set unit multiplier to 1 = 1,000
  `.nonperak`           Set unit multiplier to 1 = 1
  `.batalr`             Pause roll processing
  `.lanjutr`            Resume roll processing

### C. Bet recording and editing

Recognize both bet notations:

-   `K5`
-   `B10`
-   `5K`
-   `10B`

Implement:

  -----------------------------------------------------------------------
  Command                             Intended behavior
  ----------------------------------- -----------------------------------
  `.sk N` (reply)                     Add a player with K amount

  `.sb N` (reply)                     Add a player with B amount

  `ball` / `kall`                     Apply all eligible pin balances to
                                      the relevant side

  `.h NAME`                           Remove a player slot

  `.pindah` (reply)                   Move a player to the opposite side

  `.tambah N` (reply)                 Increase a player's amount

  `.kurangi N` (reply)                Decrease a player's amount

  `.c`                                Confirm a transfer

  `.cr`                               Remove pending transfers

  `.ht`                               Remove all decimal points

  `.p`                                Apply P status

  `.addp`                             Synchronize P values from pin
                                      balances

  `.tf`                               Send the text "tf bang" to
                                      designated players

  `.cc` (reply)                       Check a clone account
  -----------------------------------------------------------------------

Reply-based commands must validate the replied-to message and identify
the intended player/account reliably. Do not assume the exact parsing
rules when the reference does not specify them.

### D. Balance and recap

  -----------------------------------------------------------------------
  Command                             Intended behavior
  ----------------------------------- -----------------------------------
  `/rekapwin FEE K 2-0` (reply)       Calculate winning recap from a
                                      replied list

  `/tambah N` (reply)                 Increase a player's LW balance

  `/kurangi N` (reply)                Decrease a player's LW balance

  `/lunas` (reply)                    Mark a player as fully paid

  `.depo N` (reply)                   Record a player deposit

  `.wd` (reply)                       List negative pin balances

  `.defrkpw 5.5`                      Set default recap percentage

  `.rkpw`                             Generate quick recap

  `.fee K/B`                          Calculate fee for the selected side

  `.hasilfee`                         Display accumulated fees

  `.resetfee`                         Reset fee records
  -----------------------------------------------------------------------

All financial calculations must use integer-based arithmetic. Define and
test rounding rules explicitly. Fee percentages must be configurable. Do
not guess undocumented fee formulas.

### E. Alias and contact management

  Command               Intended behavior
  --------------------- ----------------------------------------
  `.sv NAME` (reply)    Save a replied user's alias
  `.svall`              Save all players currently in the list
  `.unsvall`            Remove all saved aliases
  `.unsv`               Remove an individual saved alias
  `.svlist`             Display saved aliases
  `.svdel` / `.delsv`   Delete an alias
  `.delallsv`           Delete all aliases except OWN
  `.svsync`             Normalize/synchronize names
  `.kontaklist NAME`    Display contact information
  `.svown`              Save OWN accounts
  `.unsvown`            Remove OWN status
  `.svdelown`           Delete a specific OWN entry
  `.svdelownall`        Delete all OWN entries
  `.tagu`               Tag linked accounts
  `.tags`               Tag players in the current list

### F. Access and permissions

  Command           Intended behavior
  ----------------- ----------------------------
  `.addakses`       Authorize a group
  `.delakses`       Remove group authorization
  `.akses`          Grant user access
  `.unakses`        Revoke user access
  `.lockuser`       Lock a user
  `.lockuserlist`   Display locked users
  `.onlock`         Enable player locking
  `.offlock`        Disable player locking

Implement explicit permission checks for every command. Suggested roles:

1.  Main Owner
2.  Authorized Admin
3.  Authorized User
4.  Regular User

Do not assume the exact authority of each role. Define a permission
matrix and make it configurable. Unauthorized users must not be able to
execute privileged commands. Keep group access and user access distinct.

### G. Roll and M-round system

  Command                               Intended behavior
  ------------------------------------- ------------------------------
  `.k` (reply to roll request)          Confirm a roll
  `.sets m1/m2/m3` (reply to sticker)   Configure M1/M2/M3 sticker
  `.rsets`                              Reset sticker configurations
  `.m1`                                 Start M1
  `.angkaulang`                         Repeat the previous number

Implement explicit round states and configurable roll processing. Ask
for examples where the actual roll rules are unknown.

### H. Broadcast

  Command         Intended behavior
  --------------- --------------------------------------------
  `.bc MESSAGE`   Broadcast a message to eligible chats
  `.addbl`        Add a chat/user to the broadcast blacklist
  `.delbl`        Remove an entry from the blacklist

Implement a controlled broadcast queue, configurable delays,
delivery/failure logs, duplicate prevention, and Telegram FloodWait
handling. Respect Telegram limits and do not attempt to bypass platform
restrictions.

## 3. Data model

Design normalized SQLite tables as appropriate, including:

-   `users`
-   `groups`
-   `group_settings`
-   `permissions`
-   `betting_rounds`
-   `betting_entries`
-   `player_balances`
-   `transactions`
-   `pending_transfers`
-   `aliases`
-   `contacts`
-   `own_accounts`
-   `fee_records`
-   `roll_settings`
-   `broadcast_jobs`
-   `broadcast_blacklist`
-   `audit_logs`

Add appropriate primary keys, foreign keys, unique constraints, and
indexes. Store group-specific records with a group/chat identifier so
data from different groups cannot leak into each other.

Use database migrations. Record important state-changing operations in
an audit log where useful.

## 4. Message parsing engine

Build a centralized parser separate from command business logic and
database access.

It should:

-   Recognize commands and both K/B bet notations.
-   Parse amounts and normalize names.
-   Support replied-message workflows.
-   Validate malformed or incomplete input.
-   Handle duplicate messages safely.
-   Keep message-to-player relationships where needed.
-   Handle message edits/deletions only where the feature requires it.
-   Return structured parse results and clear validation errors.

Do not mix parsing, permission checks, Telegram API calls, and SQL
queries into one large handler.

## 5. Output and user experience

Use consistent, readable Telegram formatting. Escape Markdown correctly
for the selected Telegram parse mode.

Example status output:

``` text
BOT STATUS
Group: Group Name
Status: ACTIVE
Current round: #12
K Total: 150,000
B Total: 125,000
Difference: 25,000
```

The `.list` output should group players by K and B, show each player's
amount, totals, difference, and whether a side is closed. The exact
layout should be based on examples from the reference userbot when
available.

## 6. Suggested project structure

``` text
src/
  core/
    client.js
    eventHandler.js
    commandParser.js
    permissions.js
  commands/
    control/
    betting/
    recap/
    alias/
    access/
    roll/
    broadcast/
  services/
    bettingService.js
    balanceService.js
    recapService.js
    aliasService.js
    broadcastService.js
  database/
    connection.js
    migrations/
    repositories/
  utils/
    formatter.js
    parser.js
    validators.js
    logger.js
  config/
  index.js
data/
  backups/
  migrations/
tests/
.env.example
README.md
FEATURE_MATRIX.md
```

Adapt the structure when justified, but keep responsibilities separated.
Do not put the entire application in one file.

## 7. Reliability and security

Implement:

-   Persistent Telegram sessions with secure local storage.
-   Automatic reconnection and graceful shutdown.
-   FloodWait handling and sensible request throttling.
-   Centralized error handling and useful logs.
-   Input validation and parameterized SQL.
-   Permission checks before executing commands.
-   Group-specific state isolation.
-   Idempotency or duplicate-event protection.
-   SQLite transactions for multi-step updates.
-   Safe backup and restore procedures.
-   No hardcoded API credentials, passwords, or session strings in
    source control.

Never log session strings or other secrets. Do not execute arbitrary
shell commands received through Telegram messages.

## 8. Testing

Create automated tests for:

-   Every command and its permission requirements.
-   K/B bet parsing in both formats.
-   Totals and difference calculations.
-   Balance changes and transaction history.
-   Fee and recap calculations, including rounding.
-   Reset and undo behavior.
-   Alias and OWN handling.
-   Group isolation.
-   Duplicate event handling.
-   SQLite persistence across restarts.
-   Concurrent updates and transaction rollback.
-   Broadcast queue failure handling.

Do not mark a command complete until its behavior has been tested.

## 9. Reverse-engineering workflow

The command list is only a high-level reference. Do not invent
undocumented business rules.

For each unclear feature:

1.  Identify precisely what is unknown.
2.  Ask for a real example of the command input and the original bot's
    response.
3.  Record the confirmed behavior in project documentation.
4.  Implement the behavior.
5.  Add regression tests.

Maintain `FEATURE_MATRIX.md` with:

-   Command name
-   Description
-   Input format
-   Required permission
-   Expected output
-   Dependencies
-   Implementation status
-   Test status
-   Unresolved questions

If the user provides screenshots, exported Telegram messages, or sample
outputs, analyze them as behavioral references. Do not claim exact
equivalence until the behavior has been verified.

## 10. Implementation plan

Work incrementally:

1.  Inspect the workspace and existing project before changing anything.
2.  Propose architecture and identify unanswered behavior questions.
3.  Implement the GramJS client and local SQLite foundation.
4.  Implement command parsing, permissions, and group state.
5.  Implement K/B betting and list management.
6.  Implement balances, recap, fees, and transactions.
7.  Implement aliases, contacts, and OWN accounts.
8.  Implement access controls and player locks.
9.  Implement roll and M-round features.
10. Implement broadcast.
11. Add tests, documentation, backup/restore, and deployment
    instructions.

After each phase, report what works, what was tested, and what remains.
Do not silently remove existing functionality when modifying code.

## 11. Final deliverables

Deliver:

1.  Complete working source code.
2.  Local SQLite database initialization and migrations.
3.  `.env.example`.
4.  Installation and Telegram session setup instructions.
5.  `README.md`.
6.  `FEATURE_MATRIX.md`.
7.  Automated tests.
8.  SQLite backup and restore utilities.
9.  Linux VPS deployment instructions.

## 12. Important instructions for the coding agent

-   Read this entire specification before starting.
-   Inspect the existing workspace and preserve existing user data.
-   SQLite local storage is mandatory and permanent.
-   Do not introduce remote database dependencies.
-   Do not create fake implementations or placeholder command responses.
-   Do not guess undocumented business rules.
-   Ask focused questions when reference behavior is missing.
-   Prioritize behavioral accuracy, data integrity, and maintainability
    over speed.
-   Keep the user informed of completed and pending features.

------------------------------------------------------------------------

# Reference command list

The original command inventory is grouped above. Preserve these command
spellings:

``` text
.tutor
.on .off .stop .status .autors on/off .ping .id
.list .rs .undo .undors .rk .ck .cb .ok
.perak .nonperak .batalr .lanjutr
K5 B10 5K 10B
.sk N .sb N ball kall .h NAME .pindah
.tambah N .kurangi N .c .cr .ht .p .addp .tf .cc
/rekapwin FEE K 2-0
/tambah N /kurangi N /lunas
.depo N .wd .defrkpw 5.5 .rkpw
.fee K/B .hasilfee .resetfee
.sv NAME .svall .unsvall .unsv .svlist
.svdel .delsv .delallsv .svsync .kontaklist NAME
.svown .unsvown .svdelown .svdelownall .tagu .tags
.addakses .delakses .akses .unakses
.lockuser .lockuserlist .onlock .offlock
.k .sets m1/m2/m3 .rsets .m1 .angkaulang
.bc MESSAGE .addbl .delbl
```

**Start by inspecting the workspace, then present the architecture and a
short list of unresolved behavior questions. Do not begin destructive
changes or overwrite existing files/database without confirmation.**
