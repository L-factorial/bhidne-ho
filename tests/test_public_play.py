from uuid import UUID, uuid4
import pytest
from app.durable_games.public_play import PublicPlay
from app.durable_games.store import DurableGameConflict
from app.models.action import ReliableActionCommand
from test_checkpoint_store import database


async def assert_no_room_ledger(pool):
    for table in ('ledger_games', 'game_ledger_entries', 'settlement_batches', 'settlement_transfers'):
        assert not (await pool.execute(f'SELECT 1 FROM {table} LIMIT 1')).rows, table


def test_public_nickname_length():
    from app.durable_games.matchmaking import clean_nickname
    from app.durable_games.transport import JoinRequest
    from pydantic import ValidationError

    name = 'A' * 20
    request = JoinRequest(game='marriage', id=uuid4(), nickname=name)
    assert clean_nickname(request.nickname) == name
    with pytest.raises(ValidationError):
        JoinRequest(game='marriage', id=uuid4(), nickname=name + 'B')
    with pytest.raises(ValueError):
        clean_nickname(name + 'B')


@pytest.mark.parametrize('game', ['marriage', 'callbreak', 'hatterika'])
async def test_initial_confirmation_window(database, game):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    for i in range(1, queue.minimum + 1):
        player = UUID(int=i)
        await queue.join(player, uuid4())
    # The last arrival starts the offer window in the same transaction.
    seconds, = await (await pool.execute('''
        SELECT extract(epoch FROM deadline - eligible_at)::int
        FROM matchmaking_searches WHERE player_id=%s
    ''', (player,))).fetchone()
    assert seconds == 45
    state = await service.state(player)
    assert state['status'] == 'offered'
    assert 0 < state['seconds'] <= 45


@pytest.mark.parametrize('game,n', [('marriage',2), ('callbreak',4)])
async def test_start_and_recover(database, game, n):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    players = [UUID(int=i+1) for i in range(n)]
    aliases = ['हिमाल', 'हिमाल', 'Red Panda', 'River']
    for i, p in enumerate(players):
        await pool.execute("INSERT INTO user_profiles(user_id,display_name) VALUES (%s,'Secret Profile')", (p,))
        if i == 0:
            await pool.execute("UPDATE user_profiles SET avatar_id='female_03' WHERE user_id=%s", (p,))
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
    assert [p['avatar_url'] for p in view['players']] == ['preset:female_03'] + [None] * (n - 1)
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
    await assert_no_room_ledger(pool)


@pytest.mark.parametrize('game,count', [('callbreak', 4), ('hatterika', 5)])
async def test_authenticated_queue_to_match(database, game, count):
    from test_distributed_platform import application, signup
    pool, *_ = database
    path = '/distributed/public-play'
    async with application(pool) as (client, app, server):
        board = path+'/leaderboard?game='+game
        assert (await client.get(board)).status_code == 401
        assert (await client.get(path)).status_code == 401
        headers = [(await signup(client, 'player' + str(i)))[1] for i in range(count)]
        assert (await client.get(board, headers=headers[0])).json()['me']['rating'] == 1000
        assert (await client.get(board+'&period=invalid', headers=headers[0])).status_code == 422
        for extra in ({}, {'nickname':'   '}, {'nickname':'Bot 3'}, {'nickname':'मादरचोद'},
                      {'nickname':'Sun', 'player_id':str(uuid4())}):
            rejected = await client.post(path+'/join',headers=headers[0], json={
                'game':game,'id':str(uuid4()), **extra})
            assert rejected.status_code == 422
        for i, auth in enumerate(headers):
            reply = await client.post(path+'/join',headers=auth,json={
                'game':game,'id':str(uuid4()),'nickname':f'Falcon {i}'})
            assert reply.json()['nickname'] == f'Falcon {i}'
            assert reply.status_code == 200, reply.text
        for auth in headers:
            offer = (await client.get(path, headers=auth)).json()
            assert offer['status']=='offered'
            assert (await client.post(path+'/accept', headers=auth,json={
                'game':game,'id':offer['offer_id']})).status_code == 200
        import asyncio
        for _ in range(30):
            value = (await client.get(path, headers=headers[0])).json()
            if value['status']=='playing':
                break
            await asyncio.sleep(.1)
        assert value['status']=='playing', value
        if game == 'hatterika':
            assert len(value['hatterika']['players']) == 5
            reply = await client.post(path+'/action', headers=headers[0], json={
                'match_id':value['match_id'], 'command_id':uuid4().hex, 'expected_revision':0,
                'command':'BID', 'payload':{'card':11}})
            assert reply.json()['hatterika']['bid'] == 11
            other = (await client.get(path, headers=headers[1])).json()['hatterika']
            assert other['bid'] is None and other['players'][0]['locked']
        else:
            assert [p['display_name'] for p in value['snapshot']['players']] == [f'Falcon {i}' for i in range(count)]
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


@pytest.mark.parametrize('tie', [True, False])
async def test_hatterika_public(database, tie):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues['hatterika']
    a, b = UUID(int=1), UUID(int=2)
    await pool.execute("INSERT INTO user_profiles(user_id,avatar_id) VALUES (%s,'male_04')", (a,))
    for player in (a, b):
        assert await queue.join(player, uuid4(), nickname='Panda')
    for player in (a, b):
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    await pool.execute('UPDATE matchmaking_batches SET expires_at=now()')
    await service.tick()
    match = (await service.state(a))['match_id']

    def command(i, card):
        return ReliableActionCommand(command_id=uuid4().hex, match_id=match, expected_revision=i,
                                     command='BID', payload={'card': card})

    for i in range(15):
        bid = command(i, i+1)
        await service.act(a, bid)
        await service.act(a, bid)
        view = (await PublicPlay(pool).state(b))['hatterika']
        assert not any(str(p) in str(view) for p in (a,b))
        assert [p['avatar'] for p in view['players']] == ['preset:male_04', None]
        assert view['bid'] is None and view['players'][0]['locked']
        assert len(view['rounds']) == i
        if not i:
            with pytest.raises(DurableGameConflict):
                await service.act(a, command(i, 2))
        # Carry 13 prizes, then give B the higher bid on at least 30 points.
        card = i+1 if tie or i < 13 else 28-i
        await service.act(b, command(i, card))
    result = await service.state(a)
    assert result['status'] == 'finished'
    view = result['hatterika']
    assert view['rating_change'] == (0 if tie else -15)
    assert view['rounds'][-1]['bids'] == {'1':15, '2':15 if tie else 14}
    assert [p['winner'] for p in view['players']] == [tie, True]
    assert 'ledger_amount' not in view
    await assert_no_room_ledger(pool)


async def test_hatterika_bot_takeover_and_forfeit(database):
    pool, *_ = database
    service, (a, b), match = await started(pool, 'hatterika', 2)
    await pool.execute("INSERT INTO user_profiles(user_id,avatar_id) VALUES (%s,'female_02')", (b,))
    assert (await service.state(a))['hatterika']['players'][1]['avatar'] == 'preset:female_02'
    await expire_turn(pool, match, 2)
    assert (await service.state(b))['hatterika']['public_misses'] == 1
    await service.exit(b, match)
    replacement = (await service.state(a))['hatterika']['players'][1]
    assert replacement['bot'] and replacement['avatar'] is None
    for i in range(15):
        if i:
            await expire_turn(pool, match, 2)
        await service.act(a, ReliableActionCommand(command_id=uuid4().hex, match_id=match.hex,
                                                  expected_revision=i, command='BID', payload={'card':i+1}))
    view = (await service.state(a))['hatterika']
    assert view['finished'] and view['rating'] == 1015
    assert sorted(r['bids']['2'] for r in view['rounds']) == list(range(1, 16))
    assert (await pool.execute('SELECT forfeited, delta_milli FROM public_rating_results ORDER BY player_id')).rows == [
        (False, 15000), (True, -15000)]
    await assert_no_room_ledger(pool)
