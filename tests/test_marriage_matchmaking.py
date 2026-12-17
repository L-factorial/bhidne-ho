from uuid import UUID, uuid4

import pytest

from app.durable_games.callbreak_matchmaking import CallBreakQueue
from app.durable_games.marriage_matchmaking import MarriageQueue
from test_checkpoint_store import database


async def offers(pool):
    return await (await pool.execute("""
        SELECT player_id, offer_id FROM matchmaking_searches
        WHERE game='marriage' AND offer_id IS NOT NULL ORDER BY position
    """)).fetchall()


async def close_window(pool, batch):
    # Advance both persisted deadlines together without sleeping.
    await pool.execute("UPDATE matchmaking_searches SET deadline=now() WHERE batch_id=%s", (batch,))
    await pool.execute("UPDATE matchmaking_batches SET expires_at=now() WHERE id=%s", (batch,))


@pytest.mark.parametrize('count', [2, 3, 4, 5])
async def test_pair_opens_fixed_window_and_five_confirmations_finish_early(database, count):
    pool, *_ = database
    queue = MarriageQueue(pool)
    players = [UUID(int=i) for i in range(1, count + 1)]
    first = await queue.join(players[0], uuid4())
    assert first.offer_id is None and first.batch_id is None
    pair = await queue.join(players[1], uuid4())
    assert pair.offer_id and pair.batch_id
    seconds, = await (await pool.execute("""
        SELECT extract(epoch from expires_at-clock_timestamp())::int
        FROM matchmaking_batches WHERE id=%s
    """, (pair.batch_id,))).fetchone()
    assert 0 < seconds <= 90
    for player, offer in await offers(pool):
        assert (await queue.respond(player, offer, accept=True)).ready_at is None
    for player in players[2:]:
        later = await queue.join(player, uuid4())
        assert later.batch_id == pair.batch_id
        assert later.deadline == pair.deadline
        assert later.ready_at is None
        confirmed = await queue.respond(player, later.offer_id, accept=True)
        assert bool(confirmed.ready_at) == (player == UUID(int=5))
    events = await (await pool.execute("""
        SELECT payload->>'kind' FROM command_inbox WHERE command='create-notification'
    """)).fetchall()
    assert events == [('marriage_match_offer',)] * count

    started = []

    async def start(db, batch, roster):
        started.append(roster)

    if count < 5:
        assert not await queue.start_ready(pair.batch_id, start)
        await close_window(pool, pair.batch_id)
        await MarriageQueue(pool).tick()
    assert await queue.start_ready(pair.batch_id, start)
    assert not await queue.start_ready(pair.batch_id, start)
    assert started == [tuple(players)]


async def test_full_batch_overflow_replacement_and_late_acceptance(database):
    pool, *_ = database
    queue = MarriageQueue(pool)
    players = [UUID(int=i) for i in range(1, 7)]
    searches = [await queue.join(player, uuid4()) for player in players]
    assert searches[-1].batch_id is None
    pair = searches[1]
    await queue.respond(players[4], searches[4].offer_id, accept=False)
    replacement = await queue.join(players[5], searches[5].request_id)
    assert replacement.batch_id == pair.batch_id and replacement.deadline == pair.deadline
    for player, offer in (await offers(pool))[:2]:
        await queue.respond(player, offer, accept=True)
    await close_window(pool, pair.batch_id)
    late = await queue.respond(players[5], replacement.offer_id, accept=True)
    assert late.batch_id is None and not late.accepted
    assert [user for user, _ in await offers(pool)] == players[:2]
    assert (await queue.join(players[0], searches[0].request_id)).ready_at


async def test_one_confirmation_requeues_and_cross_game_requests_are_isolated(database):
    pool, *_ = database
    queue = MarriageQueue(pool)
    other = CallBreakQueue(pool)
    a, b, c = [UUID(int=i) for i in range(1, 4)]
    first = await queue.join(a, uuid4())
    pair = await queue.join(b, uuid4())
    assert await other.join(a, uuid4()) is None
    assert await other.leave(a, first.request_id) is None
    assert await other.respond(b, pair.offer_id, accept=True) is None
    offer = (await offers(pool))[0][1]
    await queue.respond(a, offer, accept=True)
    await close_window(pool, pair.batch_id)
    await other.tick()
    assert len(await offers(pool)) == 2
    await queue.tick()
    assert await offers(pool) == []
    next_pair = await queue.join(c, uuid4())
    assert next_pair.batch_id and next_pair.batch_id != pair.batch_id
    assert [user for user, _ in await offers(pool)] == [a, c]
    assert not (await queue.respond(a, offer, accept=True)).accepted


async def test_upgrade_keeps_existing_callbreak_offer():
    from app.database import MIGRATIONS
    from pglite_support import PGlitePool

    pool = await PGlitePool.open()
    try:
        for version, sql in MIGRATIONS:
            if version == 46:
                break
            await pool.execute(sql, script=True)
        player, request, offer = uuid4(), uuid4(), uuid4()
        await pool.execute("INSERT INTO users(id,kind) VALUES (%s,'account')", (player,))
        batch, = await (await pool.execute("""
            INSERT INTO callbreak_batches(expires_at) VALUES (now()+interval '3 minutes') RETURNING id
        """)).fetchone()
        await pool.execute("""
            INSERT INTO callbreak_searches(player_id,request_id,expires_at,eligible_at,batch_id,offer_id,deadline)
            VALUES (%s,%s,now()+interval '30 minutes',now(),%s,%s,now()+interval '90 seconds')
        """, (player, request, batch, offer))
        for version, sql in MIGRATIONS:
            if version >= 46:
                await pool.execute(sql, script=True)
        assert await MarriageQueue(pool).join(player, uuid4()) is None
        active = await CallBreakQueue(pool).respond(player, offer, accept=True)
        assert active.accepted and active.batch_id == batch and active.request_id == request
    finally:
        await pool.close()
