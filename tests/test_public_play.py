from uuid import UUID, uuid4
import pytest
from app.durable_games.public_play import PublicPlay
from app.durable_games.store import DurableGameConflict
from app.models.action import ReliableActionCommand
from test_checkpoint_store import database


@pytest.mark.parametrize('game,n', [('marriage',2), ('callbreak',4)])
async def test_start_and_recover(database, game, n):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    players = [UUID(int=i+1) for i in range(n)]
    aliases = ['हिमाल', 'हिमाल', 'Red Panda', 'River']
    for i, p in enumerate(players):
        await pool.execute("INSERT INTO user_profiles(user_id,display_name) VALUES (%s,'Secret Profile')", (p,))
        assert await queue.join(p, uuid4(), nickname=aliases[i])
    for p in players:
        state = await service.state(p)
        assert state['status'] == 'offered'
        await queue.respond(p, state['offer_id'], accept=True)
    if game == 'marriage':
        await pool.execute('UPDATE matchmaking_batches SET expires_at=now()')
    await service.tick()
    state = await PublicPlay(pool).state(players[0])
    assert state['status'] == 'playing'
    view = state['snapshot']
    assert 'room_id' not in view and 'table' not in view
    assert view['your_player_id'] == 1
    assert all(str(p) not in str(view) for p in players)
    assert 'Secret Profile' not in str(view)
    assert [p['display_name'] for p in view['players']] == ['हिमाल', 'हिमाल #2', *aliases[2:n]]
    assert (await service.state(players[-1]))['snapshot']['players'] == view['players']
    assert (await (await pool.execute('SELECT display_name FROM user_profiles WHERE user_id=%s',
                                    (players[0],))).fetchone())[0] == 'Secret Profile'
    assert (await service.state(players[-1]))['snapshot']['your_player_id'] == n
    assert (await service.state(UUID(int=6)))['status'] == 'idle'
    assert (await (await pool.execute('SELECT count(*) FROM room_tables')).fetchone())[0] == 0
    command = ReliableActionCommand(match_id=state['match_id'],command_id='pick',
        expected_revision=view['game']['revision'],command='PICK_DEALER_CARD',payload={'position':1})
    with pytest.raises(DurableGameConflict):
        await service.act(UUID(int=6),command)
    if game == 'callbreak':
        await service.act(players[0], command)
        await service.act(players[0], command)
        assert (await service.state(players[0]))['snapshot']['game']['revision'] > command.expected_revision
    else:
        for player in players:
            current = (await service.state(player))['snapshot']
            await service.act(player, ReliableActionCommand(
                match_id=state['match_id'], command_id='declare',
                expected_revision=current['game']['revision'], command='DECLARE_TUNNELAS',
                payload={'melds': [], 'declaration_phase_id':current['marriage']['public']['declaration_phase_id']}))
        current = (await service.state(players[0]))['snapshot']
        await service.act(players[0], ReliableActionCommand(
            match_id=state['match_id'], command_id='fold',
            expected_revision=current['game']['revision'], command='FOLD', payload={}))
        result = await service.state(players[1])
        assert result['status']=='finished'
        assert result['snapshot']['rating_change'] > 0
        assert (await pool.execute('SELECT forfeited FROM public_rating_results')).rows == [(False,), (False,)]
    await service.exit(players[0], UUID(state['match_id']))
    assert (await service.state(players[0]))['status']=='idle'
    assert (await service.state(players[1]))['status']==('finished' if game=='marriage' else 'playing')


async def test_authenticated_queue_to_match(database):
    from test_distributed_platform import application, signup
    pool, *_ = database
    path = '/distributed/public-play'
    async with application(pool) as (client, app, server):
        board = path+'/leaderboard?game=callbreak'
        assert (await client.get(board)).status_code == 401
        assert (await client.get(path)).status_code == 401
        headers = [(await signup(client, 'player' + str(i)))[1] for i in range(4)]
        assert (await client.get(board, headers=headers[0])).json()['me']['rating'] == 1000
        assert (await client.get(board+'&period=invalid', headers=headers[0])).status_code == 422
        for extra in ({}, {'nickname':'   '}, {'nickname':'Bot 3'}, {'nickname':'मादरचोद'},
                      {'nickname':'Sun', 'player_id':str(uuid4())}):
            rejected = await client.post(path+'/join',headers=headers[0], json={
                'game':'callbreak','id':str(uuid4()), **extra})
            assert rejected.status_code == 422
        for i, auth in enumerate(headers):
            reply = await client.post(path+'/join',headers=auth,json={
                'game':'callbreak','id':str(uuid4()),'nickname':f'Falcon {i}'})
            assert reply.json()['nickname'] == f'Falcon {i}'
            assert reply.status_code == 200, reply.text
        for auth in headers:
            offer = (await client.get(path, headers=auth)).json()
            assert offer['status']=='offered'
            assert (await client.post(path+'/accept', headers=auth,json={
                'game':'callbreak','id':offer['offer_id']})).status_code == 200
        import asyncio
        for _ in range(30):
            value = (await client.get(path, headers=headers[0])).json()
            if value['status']=='playing':
                break
            await asyncio.sleep(.1)
        assert value['status']=='playing', value
        assert [p['display_name'] for p in value['snapshot']['players']] == [f'Falcon {i}' for i in range(4)]
        assert (await client.post(path+'/exit',headers=headers[0],
            json={'match_id':value['match_id']})).json()['status']=='idle'


async def test_offer_push_and_stale_notification(database):
    from test_push import devices, PushWorker
    pool, _, _, users = database
    _, providers, _ = await devices(pool, users[:2])
    queue = PublicPlay(pool).queues['marriage']
    await queue.join(UUID(int=1), uuid4())
    second = await queue.join(UUID(int=2), uuid4())
    await queue.respond(UUID(int=2), second.offer_id, accept=True)
    worker = PushWorker(pool, providers)
    await worker.send_one()
    await worker.send_one()
    assert len(providers.sent)==1
    assert providers.sent[0][1]['data']['kind']=='marriage_match_offer'


async def test_public_start_push_and_idle_cleanup(database):
    from test_push import devices, PushWorker
    pool, _, _, users = database
    _, providers, _ = await devices(pool, users[:2])
    service = PublicPlay(pool)
    queue = service.queues['marriage']
    for i in (1, 2):
        await queue.join(UUID(int=i), uuid4())
    for i in (1, 2):
        player = UUID(int=i)
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    await pool.execute('UPDATE matchmaking_batches SET expires_at=now()')
    await service.tick()
    worker = PushWorker(pool, providers)
    for _ in range(4):
        await worker.send_one()
    assert [message['data']['kind'] for _, message, _ in providers.sent] == ['public_match_started'] * 2
    await pool.execute("UPDATE public_matches SET updated_at=now()-interval '6 minutes'")
    await service.tick()
    assert (await service.state(player))['status'] == 'playing'
    await service.exit(player, UUID((await service.state(player))['match_id']))
    await pool.execute("UPDATE public_matches SET updated_at=now()-interval '25 hours'")
    await service.tick()
    assert (await service.state(player))['status'] == 'idle'


async def started(pool, kind, count):
    service = PublicPlay(pool)
    players = [UUID(int=i+1) for i in range(count)]
    async with pool.connection() as db, db.transaction():
        await service._create(db, kind, 1, players)
    match = UUID((await service.state(players[0]))['match_id'])
    return service, players, match


async def expire_turn(pool, match, seat):
    await pool.execute("""UPDATE public_matches SET due_at=now(), turns=jsonb_set(turns,
        ARRAY[%s,'deadline'], '0'::jsonb) WHERE id=%s""", (str(seat), match))
    await PublicPlay(pool)._timeout(match)


async def test_callbreak_exit_bot_and_last_human(database):
    pool, *_ = database
    service, players, match = await started(pool, 'callbreak', 4)
    await service.exit(players[0], match)
    await service.exit(players[0], match)
    assert (await service.state(players[0]))['status'] == 'idle'
    other = (await service.state(players[1]))['snapshot']
    assert other['players'][0]['display_name'] == 'Bot 1'
    assert other['game']['turn']['player_id'] == 1
    await expire_turn(pool, match, 1)
    assert (await service.state(players[1]))['snapshot']['game']['turn']['player_id'] == 2
    with pytest.raises(DurableGameConflict):
        await service.act(players[0], ReliableActionCommand(match_id=match.hex, command_id='late',
            command='PICK_DEALER_CARD', expected_revision=other['game']['revision'], payload={'position':1}))
    for player in players[1:]:
        await service.exit(player, match)
    assert (await pool.execute('SELECT games,rating_milli FROM public_ratings')).rows == [(0,1000000)]*4
    assert (await (await pool.execute('SELECT status,due_at FROM public_matches')).fetchone()) == ('abandoned', None)


async def test_marriage_departure_during_declarations(database):
    pool, *_ = database
    service, players, match = await started(pool, 'marriage', 3)
    await service.exit(players[1], match)
    state = await service.state(players[0])
    assert state['status'] == 'playing'
    assert state['snapshot']['marriage']['public']['players'][1]['folded']
    await service.exit(players[0], match)
    result = await service.state(players[2])
    assert result['status'] == 'finished'
    assert result['snapshot']['marriage']['public']['players'][2]['finished']
    assert result['snapshot']['rating_change'] == 15
    assert (await pool.execute('SELECT forfeited FROM public_rating_results ORDER BY player_id')).rows == [
        (True,), (True,), (False,)]


async def test_marriage_timeout_draw_discard_and_permanent_fold(database):
    pool, *_ = database
    service, players, match = await started(pool, 'marriage', 2)
    for seat in (1, 2, 1, 2):
        await expire_turn(pool, match, seat)
    state = (await service.state(players[0]))['snapshot']
    assert state['public_misses'] == 2
    assert state['game']['turn']['player_id'] == 1
    assert len(state['marriage']['private']['hand']) == 21
    await expire_turn(pool, match, 1)
    assert (await service.state(players[0]))['status'] == 'idle'
    assert (await service.state(players[1]))['status'] == 'finished'


async def test_grace_resume_reset_and_third_miss(database):
    pool, *_ = database
    service, players, match = await started(pool, 'callbreak', 4)
    await pool.execute("UPDATE public_participants SET last_seen=now()-interval '15 seconds',misses=2")
    await expire_turn(pool, match, 1)
    state = (await PublicPlay(pool).state(players[0]))['snapshot']
    assert 0 < state['remaining_ms'] <= 45000
    await service.act(players[0], ReliableActionCommand(match_id=match.hex, command_id='resumed',
        command='PICK_DEALER_CARD', expected_revision=state['game']['revision'], payload={'position':1}))
    assert (await service.state(players[0]))['snapshot']['public_misses'] == 0
    await pool.execute("UPDATE public_participants SET last_seen=now()-interval '65 seconds'")
    await expire_turn(pool, match, 2)
    assert (await service.state(players[1]))['status'] == 'idle'
    await expire_turn(pool, match, 2)
    assert (await service.state(players[0]))['snapshot']['game']['turn']['player_id'] == 3


async def test_callbreak_automatic_moves_through_full_deal(database):
    from app.durable_games.public_turns import automatic_move, schedule
    from app.durable_games.view_generation import _projection
    pool, *_ = database
    await started(pool, 'callbreak', 4)
    checkpoint, = await (await pool.execute('SELECT checkpoint FROM public_matches')).fetchone()
    host, game = _projection(checkpoint, {}, 0)
    for _ in range(300):
        turns = schedule(game, {}, set(), 0)
        assert turns
        automatic_move(host, game, next(iter(turns)))
        if game.state.completed_deals:
            break
    assert game.state.completed_deals


async def test_sweep_preserves_other_players_clocks_and_ignores_repeat(database):
    pool, *_ = database
    service, players, match = await started(pool, 'marriage', 3)
    original, = await (await pool.execute("SELECT turns FROM public_matches")).fetchone()
    await pool.execute("""UPDATE public_matches SET due_at=now(),
        turns=jsonb_set(turns, '{1,deadline}', '0'::jsonb)""")
    await PublicPlay(pool).tick()
    await PublicPlay(pool).tick()
    remaining, = await (await pool.execute("SELECT turns FROM public_matches")).fetchone()
    assert remaining == {seat: original[seat] for seat in ('2', '3')}
    assert (await service.state(players[0]))['snapshot']['public_misses'] == 1
    await service.exit(players[0], match)
    assert (await service.state(players[1]))['status'] == 'playing'
