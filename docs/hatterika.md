# Hatterika! / हत्तेरिका!

Hatterika! is the same game known in English as **What the Heck!** Open **Basic Game Rules** in the table menu during room play, bot practice or public play.

## Friends & Family

Choose **Create game table → Hatterika!**, choose a room and optionally invite players. You can also create a game from inside a room. Each table has its own name, invitations and seats. A room can host multiple Hatterika tables. Join from **Play** or from the room. The host starts with two to five human players. Bot opponents are available in practice.

Back keeps your seat. **Return to table** reopens the selected table. **Leave table** releases your seat. Leaving during play cancels the unfinished match for everyone. Waiting and completed tables expire after 30 minutes of inactivity.

Each round has a 60-second bid clock. At timeout the server picks a random unused card for each missing bid. Locked bids stay unchanged. The next clock starts when the server resolves the round, including time spent showing the previous result.

The server shuffles +1 through +10 and −1 through −5. Each player gets bids 1 through 15. Once a bid is locked it cannot change. After everyone locks, all bids appear together and duplicate values are crossed out. Every bid is spent. Locking a bid preserves the tray position. The 5.2-second reveal temporarily replaces the tray, which returns in the same position for the next round. If any bids clash, a single two-second “Hatterika!” callout extends the reveal to 7.2 seconds before the result. The deciding bid and player light up in green for gains or red for penalties. The scoring card moves to that seat and the displayed total updates on arrival. With reduced motion enabled, the same stages use static highlights. The next round or final standings appear automatically.

The sign of the combined value determines which unique bid receives it. Positive goes to the highest, negative to the lowest. With no unique bid, the value carries to the next round. Zero consumes the bids and awards nothing. Any unresolved value after round 15 is discarded. All players tied at the highest score win.

## Scores and storage

Game summary shows completed rounds and current scores. Table summary shows each seated player's cumulative score before the latest completed game, points from that game, and the new total. Returning players carry their totals into the next match. Each completed match settles independently in the room ledger. Each winner receives one point per losing player and each loser gives one point per winner. An all-player tie or an abandoned match creates no transfer. Room results do not affect public ratings.

## Shared runtime and rollout

Apply migration 54 and upgrade all distributed server workers before releasing the new client. Older workers cannot decode Hatterika checkpoints. New distributed Friends & Family tables use the shared table and game command lanes, recovery, invitations, private views, notifications and settlement jobs. A bid identifies the match and round. Other players' bids in that same round do not invalidate it. Each player sees only their own hand and locked bid until reveal.

Existing per-room tables and invitations remain accessible through `/hatterika` until released or expired. Their scores stay with those tables. The single-process development client still uses this legacy route. Migration 53's seat checks cover both paths. Public play and offline practice keep their existing game flows.

## One seat per player

Migration 53 checks all public matches in play, regular social table reservations
and room Hatterika seats before admitting a player. Public matchmaking checks
again when creating a match. Back keeps the seat. Leave releases the player's
seat. On a legacy table a seated player can also leave from the lobby while waiting using
the listed revision. If the game starts first, the stale leave is rejected.
Legacy waiting tables expire after 30 minutes of inactivity. Unplayed tables clear
their roster on expiry or End. Completed scores and the roster of a match
ended during play remain available for a rematch. Restarting checks everyone again.
Offline practice is independent of these account reservations.

## Friends & Family chat and pokes

During bidding, use the chat bubble on the left of the hand bar for table chat and the hand on the right to poke another seated human. The same controls work with the bid drawer open or closed. Reactions and punchlines are visible at the table. They are not private messages. Public matches and offline practice have no table social controls.

Shared tables use the common table social controls and delivery streams. For legacy tables, the authenticated POST endpoint at `/hatterika/{room_id}/social` checks membership, the current match and seat ownership. It shares the table write lock without changing game revisions or bids. The distributed server enforces account posting rules and filters blocked contacts. Current participants receive events in the existing game poll, with a viewer-specific cache tag to skip unchanged history. Up to 50 recent events are kept in the room table state. Chat is shown for up to an hour and reactions for five seconds. Resetting the match clears the history.

## Bot practice

Practice with Bots works offline for guests and signed-in players. The default table has three bots. Add or remove bots before starting to play with one to four opponents. Each bot shuffles its entire bidding order before the first bid. At the start of each round the slots are empty. Bots place face-down cards in random order, starting after 0.8–1.25 seconds and then 0.35–0.8 seconds apart. You can bid immediately. Bids stay hidden until everyone has played. Practice saves the current game on the device separately for each account and the guest. Opening the game again resumes that save. Practice never changes public ratings.

## Public play

Migration 52 adds Hatterika to the distributed matchmaking and rating tables. The first two players open a 45-second confirmation window. Five confirmations start play early. Public bids use the authenticated account, match ID, completed round count, and a unique command ID. Only the caller sees their pending bid. Others see a lock until all bids arrive. The server preserves each remaining player's deadline when someone bids. A new round allows nine seconds for polling and playback before the 60-second bidding allowance.

A missed turn spends a random remaining bid. Three consecutive misses or leaving transfers the seat to a bot. The original player forfeits to everyone who stays. If all leave, the match is abandoned and ratings stay unchanged.

### Ranking

Public Hatterika uses its own Elo rating starting at 1,000. When the game ends, compare each pair of players by final net score. A higher score earns 1, a tie earns 0.5, and a lower score earns 0. Two forfeits skip their comparison. The bot has no rating.

For each pair, expected score is `1 / (1 + 10^((opponent rating − player rating) / 400))`. Transfer `30 × weight × (actual − expected) / (player count − 1)` rating points, rounded to thousandths. Use the same pregame ratings for every pair. The first three meetings per pair each UTC day have full weight, the next three half weight, then quarter weight. With equal starting ratings and full weight, a sole winner gains 15 points at any table size.

The standings show players after 10 rated games. All-time rank uses current rating. Weekly and monthly ranks use net rating gains during the current UTC period. Equal values share a rank.

## Verification

Run `python -m pytest tests/test_hatterika.py` with PGLITE_MODULE pointing to the installed PGlite package for SQL and distributed route coverage. The browser test in `client/tests/browser/hatterika.cjs` uses a disposable guest-enabled local server serving the legacy web export at /index.html. Set TEST_WEB_URL to that origin. It exercises two games, both summaries, a new roster and two independent browser sessions.

Public tests in `tests/test_public_play.py` and `tests/test_public_ratings.py` exercise authenticated matchmaking, private bids, timeouts, forfeits and ranking. The browser test `client/tests/browser/hatterika-modes.cjs` uses the same local server with offline practice and simulated public responses.
