# Hatterika! / हत्तेरिका!

Hatterika! is the same game known in English as **What the Heck!** Open **Basic Game Rules** in the table menu during room play, bot practice or public play.

In Friends & Family, choose **Create game table**, select **Hatterika!** and choose a room. From inside a room, use **Create game** and select **Hatterika!**. Select players in the optional invitation field, then choose **Create game** to take a seat or return to that room’s single Hatterika table. Before play starts, seated players can use **Invite people** while seats are available. Invitations appear in **Friends & Family → Play**. Open the invitation and choose **Join table**. Tap another human player’s avatar to send or accept a friend request. The first player hosts and can fill spare seats with bots. Start with two to five seats. Back keeps your seat. Choose **Return to table** in the room or under **Friends & Family → Play** to resume. Use **Leave table** in the game menu to release it. A player leaving during a game cancels that unfinished game for everyone. Each round has one 60-second bid clock. At zero the server picks a random unused card for each player who has not bid. Locked bids stay unchanged. The next clock starts when the server resolves the round, including the time spent showing the previous result.

Before the game starts and between games, 30 minutes of inactivity releases all seat reservations. The roster and completed scores remain available for a rematch. Accepted table changes restart the idle clock. Reading the table, chat and pokes do not extend either clock. The countdown turns red in the last 30 seconds.

The server checks deadlines even when everyone has closed the app. The database stores deadlines in the room snapshot. Tables saved before timers were introduced get a full first interval when the server discovers them.

The server shuffles +1 through +10 and −1 through −5. Each player gets bids 1 through 15. Once a bid is locked it cannot change. After everyone locks, all bids appear together and duplicate values are crossed out. Every bid is spent. Locking a bid preserves the tray position. The 5.2-second reveal temporarily replaces the tray, which returns in the same position for the next round. If any bids clash, a single two-second “Hatterika!” callout extends the reveal to 7.2 seconds before the result. The deciding bid and player light up in green for gains or red for penalties. The scoring card moves to that seat and the displayed total updates on arrival. With reduced motion enabled, the same stages use static highlights. The next round or final standings appear automatically.

The sign of the combined value determines which unique bid receives it. Positive goes to the highest, negative to the lowest. With no unique bid, the value carries to the next round. Zero consumes the bids and awards nothing. Any unresolved value after round 15 is discarded. All players tied at the highest score win.

## Scores and storage

Game summary shows completed rounds and current scores. Table summary shows each seated player's cumulative score before the latest completed game, points from that game, and the new total. Scores follow the seat through rematches. Leaving releases that seat's scores. The last human leaving clears the table. Room games have no configuration, ledger, settlement, or rating changes.

Authenticated `GET /hatterika` lists only the caller’s reserved seats and available invitations. Invitations are stored with the room table and expire on start, idle timeout or the inviter’s departure. They do not reserve seats or grant private room membership.

One table per room uses authenticated GET and POST requests at `/hatterika/{room_id}`. The open client polls every 1.2 seconds. Table changes require the observed version. Bids use the match ID and round number so simultaneous players can submit without a version conflict. Only the requesting player's hand and current bid are returned. Bots choose randomly from their own remaining cards before human submissions.

PostgreSQL migration 51 stores current state and removes departed members. Writes serialize per room across workers. The single-process memory runtime stores state until restart. This separate room entry does not participate in the shared table list, invitations or public matchmaking.

## One seat per player

Migration 53 checks all public matches in play, regular social table reservations
and room Hatterika seats before admitting a player. Public matchmaking checks
again when creating a match. Back keeps the seat. Leave releases the player's
seat, and the host's End action releases the room Hatterika reservations while
retaining the roster and scores for a rematch. Restarting checks everyone again.
Offline practice is independent of these account reservations.

## Friends & Family chat and pokes

During bidding, use the chat bubble on the left of the hand bar for table chat and the hand on the right to poke another seated human. The same controls work with the bid drawer open or closed. Reactions and punchlines are visible at the table. They are not private messages. Public matches and offline practice have no table social controls.

The authenticated POST endpoint at `/hatterika/{room_id}/social` checks membership, the current match and seat ownership. It shares the table write lock without changing game revisions or bids. The distributed server enforces account posting rules and filters blocked contacts. Current participants receive events in the existing game poll, with a viewer-specific cache tag to skip unchanged history. Up to 50 recent events are kept in the room table state. Chat is shown for up to an hour and reactions for five seconds. Resetting the match clears the history.

## Bot practice

Practice with Bots works offline for guests and signed-in players. The default table has three bots. Add or remove bots before starting to play with one to four opponents. Each bot shuffles its entire bidding order before the first bid. At the start of each round the slots are empty. Bots place face-down cards in random order, starting after 0.8–1.25 seconds and then 0.35–0.8 seconds apart. You can bid immediately. Bids stay hidden until everyone has played. Practice saves the current game on the device separately for each account and the guest. Opening the game again resumes that save. Practice never changes public ratings.

## Public play

Migration 52 adds Hatterika to the distributed matchmaking and rating tables. The first two players open a 90-second confirmation window. Five confirmations start play early. Public bids use the authenticated account, match ID, completed round count, and a unique command ID. Only the caller sees their pending bid. Others see a lock until all bids arrive. The server preserves each remaining player's deadline when someone bids. A new round allows nine seconds for polling and playback before the 60-second bidding allowance.

A missed turn spends a random remaining bid. Three consecutive misses or leaving transfers the seat to a bot. The original player forfeits to everyone who stays. If all leave, the match is abandoned and ratings stay unchanged.

### Ranking

Public Hatterika uses its own Elo rating starting at 1,000. When the game ends, compare each pair of players by final net score. A higher score earns 1, a tie earns 0.5, and a lower score earns 0. Two forfeits skip their comparison. The bot has no rating.

For each pair, expected score is `1 / (1 + 10^((opponent rating − player rating) / 400))`. Transfer `30 × weight × (actual − expected) / (player count − 1)` rating points, rounded to thousandths. Use the same pregame ratings for every pair. The first three meetings per pair each UTC day have full weight, the next three half weight, then quarter weight. With equal starting ratings and full weight, a sole winner gains 15 points at any table size.

The standings show players after 10 rated games. All-time rank uses current rating. Weekly and monthly ranks use net rating gains during the current UTC period. Equal values share a rank.

## Verification

Run `python -m pytest tests/test_hatterika.py` with PGLITE_MODULE pointing to the installed PGlite package for SQL and distributed route coverage. The browser test in `client/tests/browser/hatterika.cjs` uses a disposable guest-enabled local server serving the legacy web export at /index.html. Set TEST_WEB_URL to that origin. It exercises two games, both summaries, a new roster and two independent browser sessions.

Public tests in `tests/test_public_play.py` and `tests/test_public_ratings.py` exercise authenticated matchmaking, private bids, timeouts, forfeits and ranking. The browser test `client/tests/browser/hatterika-modes.cjs` uses the same local server with offline practice and simulated public responses.
