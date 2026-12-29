"""Pairwise Elo for completed public matches. Ratings use thousandths of a point."""
from itertools import combinations
from uuid import UUID

from marriage.scoring import calculate_scores
from .checkpoint_store import user_uuid

START = 1_000_000
QUALIFY = 10
K = 30_000


def deltas(kind, ratings, scores, winners, forfeits, meetings):
    """Use one pre-match rating snapshot and transfer each pair's change once."""
    changes = dict.fromkeys(ratings, 0)
    for a, b in combinations(sorted(ratings), 2):
        if a in forfeits and b in forfeits:
            continue
        if a in forfeits or b in forfeits:
            actual = float(b in forfeits)
        else:
            win = (int(a in winners) - int(b in winners) + 1) / 2
            points = (int(scores[a] > scores[b]) - int(scores[a] < scores[b]) + 1) / 2
            if kind == 'hatterika':
                actual = points
            elif kind == 'marriage':
                actual = .7 * win + .3 * points
            else:
                # Shared winners tie even when an optional victory rule overrides scores.
                actual = win if a in winners or b in winners else points
        expected = 1 / (1 + 10 ** ((ratings[b] - ratings[a]) / 400_000))
        prior = meetings.get((a, b), 0)
        weight = 1 if prior < 3 else .5 if prior < 6 else .25
        change = round(K * weight * (actual - expected) / (len(ratings) - 1))
        changes[a] += change
        changes[b] -= change
    return changes


def callbreak_winners(state, bots):
    """Keep rule-based winners when eligible, otherwise rank remaining seats."""
    eligible = [seat for seat in range(1, len(state.score_tenths) + 1) if seat not in bots]
    winners = [seat for seat in state.winners if seat in eligible]
    if winners or not eligible:
        return winners
    best = max(state.score_tenths[seat - 1] for seat in eligible)
    return [seat for seat in eligible if state.score_tenths[seat - 1] == best]


async def settle(db, game, humans):
    """Called while holding the match lock, in the terminal checkpoint transaction."""
    players = [user_uuid(user) for user in game.users]
    forfeits = {user_uuid(user) for user in game.users if user not in humans}
    scores, winners = {}, set()
    if humans:
        if not game.finished:
            raise ValueError('Cannot rate a live game')
        if game.marriage_target:
            result = calculate_scores(game.marriage_target.adapter.checkpoint().get_state())
            scores = {players[int(p.player_id)-1]: p.net_points for p in result.players}
            winners = {players[int(result.winner)-1]}
        else:
            scores = dict(zip(players, game.state.score_tenths, strict=True))
            bots = {i for i, player in enumerate(players, 1) if player in forfeits}
            winners = {players[i-1] for i in callbreak_winners(game.state, bots)}
    await record_result(db, UUID(game.match_id), game.game_type, players, scores, winners, forfeits)


async def record_result(db, match, kind, players, scores, winners, forfeits):
    abandoned = len(forfeits) == len(players)
    inserted = await (await db.execute("""INSERT INTO public_rating_matches(match_id,game,abandoned)
        VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING match_id""",
        (match, kind, abandoned))).fetchone()
    if not inserted:
        return
    # A leaver can already be in another game. Always lock accounts in UUID order.
    await db.execute("""INSERT INTO public_rank_aliases(player_id)
        SELECT id FROM users WHERE id=ANY(%s::uuid[])
        AND NOT EXISTS(SELECT 1 FROM public_rank_aliases a WHERE a.player_id=users.id)
        ORDER BY id ON CONFLICT DO NOTHING""", (players,))
    await db.execute("""INSERT INTO public_ratings(game,player_id)
        SELECT %s,unnest(%s::uuid[]) ORDER BY 2 ON CONFLICT DO NOTHING""", (kind, players))
    ratings = dict(await (await db.execute("""SELECT player_id,rating_milli FROM public_ratings
        WHERE game=%s AND player_id=ANY(%s::uuid[]) ORDER BY player_id FOR UPDATE""",
        (kind, players))).fetchall())
    meetings = await (await db.execute("""SELECT a.player_id,b.player_id,count(*)
        FROM public_rating_matches m JOIN public_rating_results a USING(match_id)
        JOIN public_rating_results b USING(match_id)
        WHERE m.game=%s AND NOT m.abandoned AND a.player_id<b.player_id
          AND a.player_id=ANY(%s::uuid[]) AND b.player_id=ANY(%s::uuid[])
          AND m.completed_at>=date_trunc('day',now(),'UTC')
        GROUP BY a.player_id,b.player_id""", (kind, players, players))).fetchall()
    changes = deltas(kind, ratings, scores, winners, forfeits, {(a,b): n for a,b,n in meetings})
    for player, change in changes.items():
        await db.execute("""INSERT INTO public_rating_results
            (match_id,player_id,forfeited,delta_milli,rating_after) VALUES (%s,%s,%s,%s,%s)""",
            (match, player, player in forfeits, change, ratings[player] + change))
        if not abandoned:
            await db.execute("""UPDATE public_ratings SET rating_milli=rating_milli+%s,games=games+1
                WHERE game=%s AND player_id=%s""", (change, kind, player))


def tier(rating):
    for minimum, label in ((2000,'grandmaster'), (1700,'master'), (1500,'diamond'),
                           (1300,'platinum'), (1100,'gold'), (900,'silver')):
        if rating >= minimum:
            return label
    return 'bronze'


def alias(identity):
    # One independent sequence across games. Every block uses all 64 names
    # once, so the displayed alias is unique without exposing an account UUID.
    colors = ('Amber', 'Blue', 'Golden', 'Silver', 'Green', 'Ruby', 'Indigo', 'Snow')
    animals = ('Yak', 'Falcon', 'Fox', 'Panda', 'Owl', 'Tiger', 'Deer', 'Otter')
    block, index = divmod(identity - 1, len(colors) * len(animals))
    color, animal = divmod((index * 29 + 17) % (len(colors) * len(animals)), len(animals))
    return f'{colors[color]} {animals[animal]} {block+1:03d}'


async def standings(pool, player, kind, period):
    window = {'weekly':'week', 'monthly':'month', 'all':None}[period]
    async with pool.connection() as db:
        rows = await (await db.execute("""
            WITH recent AS (
                SELECT e.player_id,count(*) games,sum(e.delta_milli) gain
                FROM public_rating_matches m JOIN public_rating_results e USING(match_id)
                WHERE %s::text IS NOT NULL AND m.game=%s AND NOT m.abandoned
                  AND m.completed_at>=date_trunc(%s::text,now(),'UTC')
                GROUP BY e.player_id
            ), eligible AS (
                SELECT r.player_id, a.alias_id,r.games total,r.rating_milli,
                    CASE WHEN %s THEN r.games ELSE coalesce(t.games,0) END games,
                    CASE WHEN %s THEN r.rating_milli ELSE coalesce(t.gain,0) END metric
                FROM public_ratings r JOIN public_rank_aliases a USING(player_id)
                JOIN users u ON u.id=r.player_id LEFT JOIN recent t USING(player_id)
                WHERE r.game=%s AND NOT u.erased AND NOT u.deletion_pending
                  AND (u.suspended_until IS NULL OR u.suspended_until<=now())
            ), ranked AS (
                SELECT *,rank() OVER (ORDER BY metric DESC) place FROM eligible
                WHERE total>=%s AND games>0
            )
            SELECT e.player_id,e.alias_id,e.total,e.rating_milli,e.games,e.metric,r.place
            FROM eligible e LEFT JOIN ranked r USING(player_id)
            WHERE r.place<=100 OR e.player_id=%s ORDER BY r.place,e.alias_id
        """, (window,kind,window,window is None,window is None,kind,QUALIFY,player))).fetchall()
    mine = dict(rank=None, name=None, games=0, total=0, rating=START//1000, gain=0, tier=tier(START//1000))
    leaders = []
    for account, identity, total, rating, games, metric, rank in rows:
        value = round(rating / 1000)
        entry = dict(rank=rank, name=alias(identity), games=games, total=total,
                     rating=value, gain=round(metric / 1000) if window else 0, tier=tier(value))
        if account == player:
            mine = entry
        if rank and len(leaders) < 100:
            leaders.append(entry)
    return dict(leaders=leaders, me=mine, qualifying_games=QUALIFY)
