# Public Play ratings

Migration 50 adds the rating tables. Deploy migrations through 50 before starting the updated distributed server. Existing finished matches are not backfilled. Deploy the leaderboard client after the server. Private games and practice never call the rating writer.

## Settlement

Only the terminal Public Play transaction calls `settle`. The server reads the engine's original ordered roster and the remaining human participants under the match lock. Match nicknames and leaderboard names have no role in rating calculations. The match ID is a unique receipt. The receipt, result rows, aggregate ratings and final checkpoint commit together. Retrying a completed settlement cannot apply it twice. Results survive the one-day checkpoint cleanup.

Both games start at 1,000 with K = 30. For each unordered pair, use the pre-match ratings to calculate the expected score of A against B.

    expected = 1 / (1 + 10 ** ((ratingB - ratingA) / 400))
    changeA = 30 * weight * (actual - expected) / (players - 1)
    changeB = -changeA

Round each transfer to the nearest thousandth of a rating point. Ranks use the stored precision. Displayed ratings, changes and tiers use whole points.

- Call Break scores each pair as 1, 0.5 or 0 for better, tied or worse final placement. Engine winners outrank other players and shared winners tie.
- Marriage uses 70% winner comparison and 30% net points comparison. Two non-winners split the winner comparison equally. A regular Fold retains the engine result.
- Leaving during play or missing three consecutive turns forfeits every comparison against remaining players. Two forfeiting opponents exchange no points. Bots have no account or score. If everyone leaves, record the abandonment without changing ratings or game counts.
- For each pair and game, the first three completed matches per UTC day carry full weight. Matches four through six carry half weight. Later matches carry quarter weight. Search priority is unchanged.

## Standings

Authenticated GET `/distributed/public-play/leaderboard?game=marriage&period=all` accepts games `marriage` and `callbreak` and periods `all`, `weekly` and `monthly`. It returns the first 100 qualifying entries plus the caller's standing. Each account uses a separate persistent leaderboard alias across games. No profile names, account IDs or match nicknames appear on the board. Suspended, pending deletion and erased users are excluded.

Eligibility requires ten completed rated games in that game, including forfeits. All-time standings use rating. Period standings use net change since Monday or the start of the month at 00:00 UTC and require a game in that period. Ties share rank and skip the following positions. There is no rating reset.
