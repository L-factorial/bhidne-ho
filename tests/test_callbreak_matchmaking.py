from uuid import UUID, uuid4

from app.durable_games.callbreak_matchmaking import CallBreakQueue
from test_checkpoint_store import database


async def entries(pool):
    return await (await pool.execute("""
        SELECT player_id, batch_id, offer_id, accepted FROM matchmaking_searches ORDER BY position
    """)).fetchall()


async def test_fifo_decline_and_start_once(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    players = [UUID(int=i) for i in range(1, 7)]
    for player in players[:3]:
        assert (await queue.join(player, uuid4()))[1] is None
    for player in players[3:]:
        await queue.join(player, uuid4())
    group = await entries(pool)
    batch = group[0][1]
    assert batch and [row[1] for row in group] == [batch] * 4 + [None, None]
    assert len({row[2] for row in group[:4]}) == 4
    for player, _, offer, _ in group[:3]:
        assert (await queue.respond(player, offer, accept=True))[-1] is None
    await queue.respond(players[3], group[3][2], accept=False)
    changed = await entries(pool)
    assert changed[:3] == [(*row[:3], True) for row in group[:3]]
    assert changed[3][:2] == (players[4], batch)
    assert changed[4] == group[5]
    assert await queue.respond(players[3], group[3][2], accept=True) is None
    start = await queue.respond(players[4], changed[3][2], accept=True)
    assert start[-1] is not None
    assert await queue.respond(players[4], changed[3][2], accept=True) == start
    assert await queue.leave(players[4], start[0]) == start


async def test_timeout_replacement_and_late_response(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    players = [UUID(int=i) for i in range(1, 7)]
    for player in players:
        await queue.join(player, uuid4())
    group = await entries(pool)
    await pool.execute("UPDATE matchmaking_searches SET deadline=now() WHERE player_id=%s", (players[0],))
    await CallBreakQueue(pool).tick()
    changed = await entries(pool)
    assert changed[-1] == (players[0], None, None, False)
    assert changed[3][0:2] == (players[4], group[0][1])
    await queue.respond(players[0], group[0][2], accept=True)
    assert await entries(pool) == changed


async def test_full_batches_are_protected_and_new_player_fills_hole(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    await pool.execute("INSERT INTO users(id, kind) SELECT gen_random_uuid(),'account' FROM generate_series(1,3)")
    players = [r[0] for r in await (await pool.execute('SELECT id FROM users ORDER BY id')).fetchall()]
    for player in players[:8]:
        joined = await queue.join(player, uuid4())
        assert await queue.join(player, joined.request_id) == joined
    group = await entries(pool)
    assert len(group) == 8
    assert group[0][1] != group[4][1]
    await queue.respond(players[1], group[1][2], accept=False)
    assert (await entries(pool))[-4:] == group[4:]
    replacement = await queue.join(players[8], uuid4())
    assert replacement.batch_id == group[0][1]
    assert (await entries(pool))[3:7] == group[4:]
    seconds, = await (await pool.execute("""
        SELECT extract(epoch from deadline-clock_timestamp())::int
        FROM matchmaking_searches WHERE player_id=%s
    """, (players[8],))).fetchone()
    assert 0 < seconds <= 30


async def test_cancel_rejoin_and_formation_timeout(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    a, b, c, d = [UUID(int=i) for i in range(1, 5)]
    old = await queue.join(a, uuid4())
    assert await queue.leave(a, old.request_id) is None
    current = await queue.join(a, uuid4())
    assert await queue.leave(a, old.request_id) == current
    for player in [b, c, d]:
        await queue.join(player, uuid4())
    group = await entries(pool)
    for player, _, offer, _ in group[:3]:
        await queue.respond(player, offer, accept=True)
    await queue.respond(d, group[3][2], accept=False)
    await pool.execute('UPDATE matchmaking_batches SET expires_at=now()')
    await queue.tick()
    assert await entries(pool) == [(player, None, None, False) for player in [a, b, c]]
    assert (await queue.join(d, uuid4())).batch_id != group[0][1]
    assert not (await queue.respond(a, group[0][2], accept=True)).accepted


async def test_block_before_final_confirmation_prevents_start(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    for i in range(1, 5):
        await queue.join(UUID(int=i), uuid4())
    group = await entries(pool)
    for player, _, offer, _ in group[:3]:
        await queue.respond(player, offer, accept=True)
    await pool.execute('INSERT INTO player_blocks(blocker_id,blocked_id) VALUES (%s,%s)',
                       (group[1][0], group[0][0]))
    assert (await queue.respond(group[3][0], group[3][2], accept=True)).batch_id is None
    await queue.join(UUID(int=5), uuid4())
    updated = await entries(pool)
    assert updated[1][1] is None
    assert len([row for row in updated if row[1]]) == 4


async def test_notification_inbox_only_notifies_new_offers(database):
    from app.durable_games.inbox import PostgresInboxStore
    from app.durable_games.social import SocialLaneExecutor

    pool, *_ = database
    queue = CallBreakQueue(pool)
    executor = SocialLaneExecutor(PostgresInboxStore(pool))

    async def deliver():
        lanes = await (await pool.execute("""
            SELECT lane_id FROM command_inbox WHERE command='create-notification' AND status='pending'
        """)).fetchall()
        for (lane,) in lanes:
            await executor.execute_one(lane)
        return await (await pool.execute("""
            SELECT user_id, payload->>'offer_id' FROM friend_notifications
            WHERE kind='callbreak_match_offer' ORDER BY user_id
        """)).fetchall()

    for i in range(1, 4):
        await queue.join(UUID(int=i), uuid4())
    assert await deliver() == []
    fourth = await queue.join(UUID(int=4), uuid4())
    await queue.join(UUID(int=5), uuid4())
    expected = [(user, str(offer)) for user, _, offer, _ in await entries(pool) if offer]
    assert len(expected) == 4
    assert await deliver() == expected
    await queue.respond(UUID(int=4), fourth.offer_id, accept=False)
    await queue.tick()
    assert await deliver() == expected + [(UUID(int=5), str((await entries(pool))[-1][2]))]


async def test_start_requires_four_and_rolls_back_with_failed_handoff(database):
    import pytest

    pool, *_ = database
    queue = CallBreakQueue(pool)
    players = tuple(UUID(int=i) for i in range(1, 5))
    for player in players:
        await queue.join(player, uuid4())
    group = await entries(pool)
    batch = group[0][1]
    await pool.execute("CREATE TEMP TABLE started (batch bigint PRIMARY KEY)")

    async def start(db, batch_id, roster):
        assert roster == players
        await db.execute("INSERT INTO started VALUES (%s)", (batch_id,))

    async def fail(db, batch_id, roster):
        await start(db, batch_id, roster)
        raise RuntimeError('failed start')

    for player, _, offer, _ in group[:3]:
        await queue.respond(player, offer, accept=True)
    assert not await queue.start_ready(batch, start)
    await queue.respond(players[3], group[3][2], accept=True)
    with pytest.raises(RuntimeError, match='failed start'):
        await queue.start_ready(batch, fail)
    assert len(await entries(pool)) == 4
    assert await CallBreakQueue(pool).start_ready(batch, start)
    assert not await queue.start_ready(batch, start)
    assert await entries(pool) == []
    assert await (await pool.execute('SELECT batch FROM started')).fetchall() == [(batch,)]


async def test_compatible_four_can_pass_incompatible_first_player(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    players = [UUID(int=i) for i in range(1, 6)]
    for other in players[1:3]:
        await pool.execute('INSERT INTO player_blocks(blocker_id,blocked_id) VALUES (%s,%s)',
                           (other, players[0]))
    for player in players:
        await queue.join(player, uuid4())
    group = await entries(pool)
    assert group[0][1] is None
    assert group[1][1] and all(row[1] == group[1][1] for row in group[1:])


async def test_join_replay_after_cancel_cannot_requeue(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    player, request = UUID(int=1), uuid4()
    first = await queue.join(player, request)
    assert await queue.join(player, request) == first
    assert await queue.leave(player, request) is None
    assert await CallBreakQueue(pool).join(player, request) is None
    assert await entries(pool) == []
    fresh = await queue.join(player, uuid4())
    assert fresh and fresh.request_id != request
    assert await queue.leave(player, request) == fresh


async def test_decline_at_expiry_cancels_only_the_original_offer(database):
    pool, *_ = database
    queue = CallBreakQueue(pool)
    players = [UUID(int=i) for i in range(1, 5)]
    for player in players:
        await queue.join(player, uuid4())
    player, _, offer, _ = (await entries(pool))[0]
    await pool.execute('UPDATE matchmaking_searches SET deadline=now() WHERE player_id=%s', (player,))
    await queue.tick()
    assert await queue.respond(player, offer, accept=False) is None
    new = await queue.join(player, uuid4())
    assert new.offer_id and new.offer_id != offer
    assert await queue.respond(player, offer, accept=False) == new
