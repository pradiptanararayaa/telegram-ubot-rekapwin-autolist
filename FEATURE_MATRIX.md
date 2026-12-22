# Feature Matrix

Generated from `src/commands/index.js` by `npm run docs:matrix`.

## Commands

| Command | Description | Input format | Required permission | Expected output | Dependencies | Implementation status | Test status | Unresolved questions |
|---|---|---|---|---|---|---|---|---|
| on | Start/resume a round and enable betting | .on | admin | Confirmation with active round number | group_settings, betting_rounds | implemented | yes | What happens on .on when a round is already open is assumed idempotent (resume). |
| off | Disable the bot in the current group | .off | admin | Pause confirmation | group_settings | implemented | yes | None |
| stop | Stop bot operations and close the active round | .stop | admin | Stop confirmation | group_settings, betting_rounds | implemented | yes | Distinction between .off and .stop is assumed: .off pauses, .stop closes the round. |
| status | Display current group bot status | .status | user | BOT STATUS block with group, state, round, totals, difference | group_settings, betting_rounds, betting_entries | implemented | yes | None |
| autors | Enable or disable automatic pin reset | .autors on\|off | admin | Setting confirmation | group_settings | implemented | yes | Actual pin-reset trigger and timing are not specified; flag is stored only. |
| ping | Check response time | .ping | user | Pong with measured milliseconds | Telegram adapter | implemented | yes | None |
| id | Display relevant Telegram IDs | .id | user | Chat ID, sender ID, replied user/message ID if any | Telegram event | implemented | yes | None |
| tutor | Display complete command documentation | .tutor | user | Generated command list with inputs and permissions | command registry | implemented | yes | None |
| list | Display the current K/B betting list | .list | user | Grouped K/B list, totals, difference, closed state, P marker | betting_entries, aliases | implemented | yes | Exact reference layout; current layout follows specification example. |
| rs | Reset the current list | .rs | admin | Reset confirmation; snapshot stored for undo | betting_entries, round_snapshots | implemented | yes | Reference may clear different fields; current resets entries and reopens sides. |
| undo | Restore the previous list state | .undo | admin | Restore confirmation | round_snapshots | implemented | yes | Reference stack depth is unknown; implementation is single-step per snapshot stack. |
| undors | Alias for .undo | .undors | admin | Restore confirmation | round_snapshots | implemented | yes | None |
| rk | Calculate K total, B total, and difference | .rk | user | K total, B total, difference | betting_entries | implemented | yes | None |
| ck | Close K betting | .ck | admin | Close confirmation | betting_rounds | implemented | yes | None |
| cb | Close B betting | .cb | admin | Close confirmation | betting_rounds | implemented | yes | None |
| ok | Reopen both sides | .ok | admin | Reopen confirmation | betting_rounds | implemented | yes | None |
| perak | Set unit multiplier to 1 = 1,000 | .perak | admin | Mode confirmation | group_settings | implemented | yes | Whether existing entries are recalculated is assumed no; new entries use new multiplier. |
| nonperak | Set unit multiplier to 1 = 1 | .nonperak | admin | Mode confirmation | group_settings | implemented | yes | See .perak. |
| batalr | Pause roll processing | .batalr | admin | Pause confirmation | group_settings | implemented | yes | None |
| lanjutr | Resume roll processing | .lanjutr | admin | Resume confirmation | group_settings | implemented | yes | None |
| sk | Add a player with K amount (reply) | .sk N (reply) | admin | Bet confirmation | betting_entries, users | implemented | yes | Reply target must have an identifiable Telegram sender. |
| sb | Add a player with B amount (reply) | .sb N (reply) | admin | Bet confirmation | betting_entries, users | implemented | yes | Same as .sk. |
| ball | Apply all eligible pin balances to side B | ball | admin | Applied player count | player_balances, betting_entries | implemented | yes | Interpreted as B-all; eligibility requires P status and positive pin balance. |
| kall | Apply all eligible pin balances to side K | kall | admin | Applied player count | player_balances, betting_entries | implemented | yes | Interpreted as K-all. |
| h | Remove a player slot | .h NAME | admin | Removal confirmation | betting_entries, aliases | implemented | yes | Name matching is exact alias/profile name, case-insensitive. |
| pindah | Move a player to the opposite side (reply) | .pindah (reply) | admin | Move confirmation | betting_entries | implemented | yes | Blocked if target side is closed; no partial move. |
| tambah | Increase a player bet amount (reply) | .tambah N (reply) | admin | Adjustment confirmation | betting_entries | implemented | yes | Player with entries on both sides is rejected as ambiguous. |
| kurangi | Decrease a player bet amount (reply) | .kurangi N (reply) | admin | Adjustment confirmation | betting_entries | implemented | yes | Clamped at zero; removing a zero entry is assumed. |
| c | Confirm pending transfer(s) | .c (reply optional) | admin | Confirmation count | pending_transfers, betting_entries | implemented | yes | Transfer initiation is assumed via .tf, which creates pending side-swap transfers. |
| cr | Remove pending transfers | .cr (reply optional) | admin | Cancellation count | pending_transfers | implemented | yes | None |
| ht | Remove all decimal points from bet amounts | .ht | admin | Changed entry count | betting_entries | implemented | yes | Assumed to drop fractional rupiah from every entry in the current round. |
| p | Apply P status to replied player | .p (reply) | admin | P status confirmation | player_balances | implemented | yes | None |
| addp | Synchronize P values from pinned balances | .addp [NAME] | admin | Sync count or set-P confirmation | player_balances, Telegram pinned message | implemented | yes | Pinned list format is not specified; parser accepts bot .list format and simple NAME amount lines. |
| tf | Send the text "tf bang" to designated players | .tf [USER_ID] (reply optional) | admin | Sent count and pending transfer count | Telegram adapter, pending_transfers | implemented | yes | Designated players default to negative LW balances; target reply is supported. |
| cc | Check a clone account | .cc (reply) | admin | Clone comparison report | own_accounts, aliases, users | implemented | yes | Clone detection compares names only; no Telegram client lookup in service. |
| rekapwin | Calculate winning recap from a replied list | /rekapwin FEE K 2-0 (reply to list) | admin | Recap report and updated LW balances/transactions | betting_entries/aliases, player_balances, transactions, fee_records | implemented | yes | Fee formula borrowed from public rekapwin reference; score multiplier 2-0=2x, 2-1=1.5x with floor fee. |
| tambah | Increase a player LW balance (reply) | /tambah N (reply) | admin | New LW balance | player_balances, transactions | implemented | yes | Amount is interpreted as direct rupiah, not unit multiplier. |
| kurangi | Decrease a player LW balance (reply) | /kurangi N (reply) | admin | New LW balance | player_balances, transactions | implemented | yes | Amount is direct rupiah. |
| lunas | Mark a player as fully paid (reply) | /lunas (reply) | admin | Zeroed LW balance and adjustment transaction | player_balances, transactions | implemented | yes | Assumed to zero LW balance with adjustment transaction. |
| depo | Record a player deposit (reply) | .depo N (reply) | admin | New LW balance | player_balances, transactions | implemented | yes | Assumed deposit credits LW balance; reference may apply to another balance. |
| wd | List negative pin balances | .wd | user | Player negative pin balance list or empty notice | player_balances | implemented | yes | None |
| defrkpw | Set default recap percentage | .defrkpw 5.5 | admin | Default percentage confirmation | group_settings | implemented | yes | None |
| rkpw | Generate quick recap | .rkpw | admin | Recap output or explanation | roll_settings, betting_entries | implemented | yes | Assumed winner side comes from last confirmed roll number (1-3 K, 4-6 B), score 2-0. |
| fee | Calculate fee for selected side | .fee K\|B | admin | Gross, fee, net | betting_entries, fee_records | implemented | yes | Uses default fee percentage and stores fee_records. |
| hasilfee | Display accumulated fees | .hasilfee | user | Fee total and records for active round (or all) | fee_records | implemented | yes | None |
| resetfee | Reset fee records | .resetfee | admin | Removed count | fee_records | implemented | yes | Scoped to active round when one exists. |
| sv | Save a replied user alias | .sv NAME (reply) | admin | Alias saved confirmation | aliases, contacts | implemented | yes | Alias uniqueness per group enforced case-insensitively. |
| svall | Save all players currently in the list | .svall | admin | Saved count | aliases, betting_entries | implemented | yes | Uses existing alias or Telegram first name. |
| unsvall | Remove all saved aliases | .unsvall | admin | Removed count | aliases | implemented | yes | None |
| unsv | Remove an individual saved alias | .unsv NAME | admin | Removal result | aliases | implemented | yes | Accepts alias name, numeric user ID, or reply context. |
| svlist | Display saved aliases | .svlist | user | Alias list with user IDs and OWN markers | aliases, own_accounts | implemented | yes | None |
| svdel | Delete an alias | .svdel NAME | admin | Deletion result | aliases | implemented | yes | Alias of .delsv. |
| delsv | Delete an alias | .delsv NAME | admin | Deletion result | aliases | implemented | yes | Alias of .svdel. |
| delallsv | Delete all aliases except OWN | .delallsv | admin | Removed count | aliases, own_accounts | implemented | yes | OWN aliases are determined by own_accounts table. |
| svsync | Normalize/synchronize names | .svsync | admin | Normalized and contact sync counts | aliases, Telegram adapter | implemented | yes | Telegram contact sync requires adapter support; failures are logged not fatal. |
| kontaklist | Display contact information | .kontaklist [NAME] | user | Contact list or filtered contacts | contacts, aliases | implemented | yes | Contacts are local DB records saved by alias flows. |
| svown | Save OWN account | .svown (reply) | admin | OWN confirmation | own_accounts | implemented | yes | Requires reply target. |
| unsvown | Remove OWN status | .unsvown [USER_ID] | admin | Removal confirmation | own_accounts | implemented | yes | Accepts numeric ID or reply target. |
| svdelown | Delete a specific OWN entry | .svdelown [USER_ID] | admin | Removal confirmation | own_accounts | implemented | yes | Same handler as .unsvown. |
| svdelownall | Delete all OWN entries | .svdelownall | admin | Removed count | own_accounts | implemented | yes | None |
| tagu | Tag linked OWN accounts | .tagu | user | HTML mentions of OWN accounts | own_accounts | implemented | yes | Tags OWN accounts only; group membership is not verified. |
| tags | Tag players in the current list | .tags | user | HTML mentions of current round players | betting_entries, aliases | implemented | yes | None |
| addakses | Authorize a group | .addakses [CHAT_ID] | owner | Authorization confirmation | groups | implemented | yes | Owner-only; no-arg authorizes current chat. |
| delakses | Remove group authorization | .delakses [CHAT_ID] | owner | Removal confirmation | groups | implemented | yes | Owner-only. |
| akses | Grant user access | .akses [USER_ID\|reply] [admin\|user] | admin | Grant confirmation | permissions | implemented | yes | Default role is user. |
| unakses | Revoke user access | .unakses USER_ID\|reply | admin | Revocation confirmation | permissions | implemented | yes | None |
| lockuser | Lock a user | .lockuser USER_ID\|reply | admin | Lock/unlock confirmation | locked_users | implemented | yes | Toggles lock if already locked. |
| lockuserlist | Display locked users | .lockuserlist | admin | Locked users list | locked_users | implemented | yes | None |
| onlock | Enable player locking | .onlock | admin | Confirmation | group_settings | implemented | yes | None |
| offlock | Disable player locking | .offlock | admin | Confirmation | group_settings | implemented | yes | None |
| k | Confirm a roll request (reply) | .k (reply to roll request) | admin | Confirmed number and side | roll_requests, roll_settings | implemented | yes | Roll request source assumed to be a dice message or number 1-6. |
| sets | Configure M1/M2/M3 sticker | .sets m1\|m2\|m3 (reply to sticker) | admin | Sticker configured confirmation | roll_settings | implemented | yes | Sticker storage uses downloaded document reference. |
| rsets | Reset sticker configurations | .rsets | admin | Reset confirmation | roll_settings | implemented | yes | None |
| m1 | Start M1 | .m1 | admin | M1 started and sends configured sticker | roll_settings, Telegram adapter | implemented | yes | M2/M3 conflict; reference M-round flow not fully specified. |
| angkaulang | Repeat previous number | .angkaulang | admin | Previous number and sticker resend if available | roll_settings | implemented | yes | Reference behavior of repeat may differ; currently replays last number. |
| bc | Broadcast a message to eligible chats | .bc MESSAGE (reply optional) | owner | Broadcast job queued summary | broadcast_jobs, broadcast_targets | implemented | yes | Target set defaults to all authorized non-blacklisted groups except current group. |
| addbl | Add chat/user to broadcast blacklist | .addbl [CHAT_ID] | owner | Blacklist confirmation | broadcast_blacklist | implemented | yes | Uses chat IDs as broadcast targets. |
| delbl | Remove entry from broadcast blacklist | .delbl [CHAT_ID] | owner | Removal confirmation | broadcast_blacklist | implemented | yes | None |

## Specification notes

- Local SQLite only. No remote database is used.
- `.tambah` / `.kurangi` without a slash modify betting entries; `/tambah` / `/kurangi` modify LW balances.
- `ball` applies pin balances to side B; `kall` applies pin balances to side K.
- Broadcast targets are authorized groups except the current group, minus blacklist entries.
- The recap formula is bounded to scores `2-0` and `2-1`; exact reference behavior must be confirmed from reference samples before claiming equivalence.
- Roll winner mapping is assumed: 1-3 = K, 4-6 = B. Sticker M1/M2/M3 flow is stored per group and queued through explicit `.k` confirmation.
