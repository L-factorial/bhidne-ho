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
            bid_id = uuid4().hex
            reply = await client.post(path+'/action', headers=headers[0], json={
                'match_id':value['match_id'], 'command_id':bid_id, 'expected_revision':0,
                'command':'BID', 'payload':{'card':11}})
            assert reply.json()['hatterika']['bid'] == 11
            check = path+'?check_command='+bid_id
            assert (await client.get(check,headers=headers[0])).json()['action_confirmed'] is True
            assert (await client.get(check,headers=headers[1])).json()['action_confirmed'] is False
            assert (await client.get(check+'x',headers=headers[0])).json()['action_confirmed'] is False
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


async def test_handoff_during_state_read_never_reports_idle(database, monkeypatch):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues['callbreak']
    players = [UUID(int=i) for i in range(1, 5)]
    for player in players:
        await queue.join(player, uuid4())
    for player in players:
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    # Replay the first SELECT from immediately before the worker commits.
    execute = pool.execute
    before = None

    async def capture(query, *args, **kwargs):
        nonlocal before
        if before is None and query.strip().startswith("SELECT"):
            before = await execute(query, *args, **kwargs)
        return await execute(query, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(pool, 'execute', capture)
        assert (await service.state(players[0]))['status'] == 'starting'
    await service.tick()
    assert (await service.state(players[0]))['status'] == 'playing'

    async def across_commit(query, *args, **kwargs):
        nonlocal before
        if before is not None and query.strip().startswith("SELECT"):
            result, before = before, None
            return result
        return await execute(query, *args, **kwargs)

    monkeypatch.setattr(pool, 'execute', across_commit)
    assert (await service.state(players[0]))['status'] == 'starting'


def test_public_hatterika_replacement_bot_cannot_win_or_share_a_win():
    from app.durable_games.hatterika_public import PublicHatterika
    users = ['a', 'b', 'c']
    game = PublicHatterika.start(users)
    for card in range(1, 16):
        for user in users:
            game.bid(user, card)
    for score in (0, 40):
        game.table.seats[1].points = score
        result = game.view('a', {}, [2], {})
        assert result['finished']
        assert [p['winner'] for p in result['players']] == [True, False, True]


def test_public_callbreak_winners_preserve_special_rules_and_exclude_replacements():
    from types import SimpleNamespace
    from app.durable_games.public_ratings import callbreak_winners
    state = SimpleNamespace(winners=[1], score_tenths=[-40, -10, -10, -20])
    assert callbreak_winners(state, []) == [1]
    assert callbreak_winners(state, [1]) == [2, 3]
    assert callbreak_winners(state, [1, 2, 3]) == [4]
    assert callbreak_winners(state, [1, 2, 3, 4]) == []
    state.winners = [1, 4]
    assert callbreak_winners(state, [1]) == [4]


async def test_failed_batch_does_not_block_another_ready_group(database, monkeypatch):
    pool, *_ = database
    service = PublicPlay(pool)
    await pool.execute("INSERT INTO users(id,kind) SELECT gen_random_uuid(),'account' FROM generate_series(1,2)")
    players = [p for p, in (await pool.execute('SELECT id FROM users ORDER BY id')).rows]
    queue = service.queues['callbreak']
    for player in players:
        await queue.join(player, uuid4())
    for player in players:
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    create = service._create

    async def fail_first(db, kind, batch, roster):
        await create(db, kind, batch, roster)
        if players[0] in roster:
            raise RuntimeError('lost first batch')

    with monkeypatch.context() as patch:
        patch.setattr(service, '_create', fail_first)
        await service.tick()
        assert (await service.state(players[0]))['status'] == 'starting'
        assert (await service.state(players[4]))['status'] == 'playing'
    await service.tick()
    assert (await service.state(players[0]))['status'] == 'playing'
    assert (await pool.execute('SELECT count(*) FROM public_matches')).rows == [(2,)]


async def test_public_callbreak_last_human_sees_settled_winner(database):
    from app.durable_games.public_turns import automatic_move, schedule
    from app.durable_games.view_generation import _projection
    pool, *_ = database
    service, players, _ = await started(pool, 'callbreak', 4)
    checkpoint, = await (await pool.execute('SELECT checkpoint FROM public_matches')).fetchone()
    host, game = _projection(checkpoint, {}, 0)
    for _ in range(1200):
        if len(game.state.completed_deals) == 4:
            break
        automatic_move(host, game, next(iter(schedule(game, {}, set(), 0))))
    assert len(game.state.completed_deals) == 4
    remaining = game.state.score_tenths.index(min(game.state.score_tenths))
    for i, player in enumerate(players):
        if i != remaining:
            await service._remove(pool, game, player)
    for _ in range(300):
        if game.finished:
            break
        automatic_move(host, game, next(iter(schedule(game, {}, set(), 0))))
    assert game.finished
    await service._save(pool, game, checkpoint, {})
    snapshot = (await service.state(players[remaining]))['snapshot']
    assert snapshot['game']['winners'] == [remaining + 1]
    assert snapshot['rating_change'] > 0


@pytest.mark.parametrize('cancel', [True, False])
@pytest.mark.parametrize('game', ['callbreak', 'marriage', 'hatterika'])
async def test_stalled_start_requires_fresh_confirmation(database, cancel, game):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    players = [UUID(int=i) for i in range(1,queue.maximum+1)]
    for player in players:
        await queue.join(player, uuid4())
    for player in players:
        search = await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    assert not (await service.state(player))['can_cancel_start']
    await pool.execute("UPDATE matchmaking_batches SET ready_at=now()-interval '15 seconds'")
    assert (await service.state(player))['can_cancel_start']
    await queue.leave(player, uuid4())
    assert (await service.state(player))['status']=='starting'
    if cancel:
        await queue.leave(player, search.request_id)
        assert (await service.state(player))['status']=='idle'
    else:
        await pool.execute("UPDATE matchmaking_batches SET ready_at=now()-interval '61 seconds'")
    assert not await queue.start_ready(search.batch_id, service._create)
    await service.tick()
    remaining = queue.maximum - int(cancel)
    state = await service.state(players[0])
    assert state['status']==('queued' if remaining < queue.minimum else 'offered')
    assert state['confirmed']==0
    assert (await pool.execute('SELECT count(*) FROM public_matches')).rows==[(0,)]


@pytest.mark.parametrize('game', ['marriage', 'hatterika'])
async def test_pair_cancels_stalled_start_and_ignores_old_confirmations(database, game):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    first, second = UUID(int=1), UUID(int=2)
    original = uuid4()
    await queue.join(first, original)
    await queue.join(second, uuid4())
    offer = (await service.state(first))['offer_id']
    for player in (first, second):
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    # A pair is handed off only at the end of the collection window.
    await pool.execute("UPDATE matchmaking_batches SET expires_at=now()")
    await queue.tick()
    assert (await service.state(first))['status'] == 'starting'
    await pool.execute("UPDATE matchmaking_batches SET ready_at=now()-interval '12 seconds'")
    await queue.leave(first, original)
    assert (await service.state(second))['status'] == 'queued'
    replacement = uuid4()
    await queue.join(first, replacement)
    await queue.leave(first, original)
    await queue.respond(first, offer, accept=True)
    fresh = await service.state(first)
    assert fresh['request_id'] == replacement
    assert fresh['offer_id'] != offer and fresh['status'] == 'offered'
    assert fresh['confirmed'] == 0


@pytest.mark.parametrize('game', ['callbreak', 'marriage', 'hatterika'])
async def test_delayed_queue_cancel_cannot_forfeit_started_match(database, game):
    pool, *_ = database
    service = PublicPlay(pool)
    queue = service.queues[game]
    players = [UUID(int=i+1) for i in range(queue.maximum)]
    for player in players:
        await queue.join(player, uuid4())
    for player in players:
        await queue.respond(player, (await service.state(player))['offer_id'], accept=True)
    await pool.execute("UPDATE matchmaking_batches SET ready_at=now()-interval '12 seconds'")
    pending = await service.state(players[0])
    assert pending['can_cancel_start']
    await service.tick()
    started_match = await service.state(players[0])
    assert started_match['status'] == 'playing'
    await queue.leave(players[0], pending['request_id'])
    for player in players:
        after = await service.state(player)
        assert after['status'] == 'playing' and after['match_id'] == started_match['match_id']


@pytest.mark.parametrize('kind', ['hatterika', 'callbreak', 'marriage'])
async def test_expired_seat_cannot_beat_timeout_worker(database, kind):
    pool, *_ = database
    service, players, match = await started(pool, kind, 4)
    state = await service.state(players[0])
    view = state.get('snapshot')
    if kind == 'hatterika':
        command, payload = 'BID', {'card': 11}
    elif kind == 'marriage':
        command = 'DECLARE_TUNNELAS'
        payload = {'melds': [], 'declaration_phase_id': view['marriage']['public']['declaration_phase_id']}
    else:
        command, payload = 'PICK_DEALER_CARD', {'position': 1}
    move = ReliableActionCommand(match_id=match.hex, command_id='late', command=command,
                                 expected_revision=view['game']['revision'] if view else 0, payload=payload)
    await pool.execute("""UPDATE public_matches SET due_at=now(),
        turns=jsonb_set(turns, '{1,deadline}', '0'::jsonb) WHERE id=%s""", (match,))
    with pytest.raises(DurableGameConflict, match='Turn expired'):
        await service.act(players[0], move)
    assert not (await service.state(players[0], check_command='late'))['action_confirmed']
    if kind == 'hatterika':
        await service.act(players[1], move)
        await service.act(players[1], move)
    await service._timeout(match)
    await service._timeout(match)
    latest = await service.state(players[0])
    assert latest.get('snapshot', latest.get('hatterika'))['public_misses'] == 1


@pytest.mark.parametrize('kind', ['hatterika', 'marriage', 'callbreak'])
@pytest.mark.parametrize('poll_first', [True, False])
async def test_reconnect_at_third_miss_preserves_one_grace_window(database, kind, poll_first):
    pool, *_ = database
    service, players, match = await started(pool, kind, 4)
    await pool.execute("""UPDATE public_participants SET misses=2,
        last_seen=now()-interval '15 seconds' WHERE player_id=%s""", (players[0],))
    await pool.execute("""UPDATE public_matches SET due_at=now(),
        turns=jsonb_set(turns,'{1,deadline}','0'::jsonb)""")
    if not poll_first:
        await service._timeout(match)
    state = await service.state(players[0])
    view = state.get('snapshot', state.get('hatterika'))
    assert state['status'] == 'playing' and view['public_misses'] == 2
    assert 0 < view['remaining_ms'] <= 45000
    await service._timeout(match)
    assert (await service.state(players[0]))['status'] == 'playing'
    await pool.execute("""UPDATE public_participants SET last_seen=now()-interval '15 seconds'
        WHERE player_id=%s""", (players[0],))
    await expire_turn(pool, match, 1)
    assert (await service.state(players[0]))['status'] == 'idle'


async def test_timeout_sweep_advances_past_full_page_of_failures(database, monkeypatch):
    pool, *_ = database
    service, players, healthy = await started(pool, 'hatterika', 2)
    await pool.execute("""UPDATE public_matches SET due_at=now(),
        turns=jsonb_set(turns,'{1,deadline}','0'::jsonb)""")
    await pool.execute("""INSERT INTO public_matches(id,batch_id,checkpoint,due_at)
        SELECT gen_random_uuid(),100+i,checkpoint,now()-interval '1 minute'
        FROM public_matches CROSS JOIN generate_series(1,65) i""")
    timeout = service._timeout
    failed = []

    async def fail_older(match):
        if match == healthy:
            return await timeout(match)
        failed.append(match)
        raise RuntimeError('Persistent failure in unrelated match')

    monkeypatch.setattr(service, '_timeout', fail_older)
    await service.tick()
    assert len(failed) == 64
    await service.tick()
    assert len(set(failed)) == 65
    assert (await service.state(players[0]))['hatterika']['public_misses'] == 1
    await service.tick()
    assert failed[65:] == failed[:64]


@pytest.mark.parametrize('count,source', [(2, 'stock'), (3, 'discard'), (4, 'stock'), (5, 'discard')])
async def test_marriage_maal_after_draw_and_reconnect(database, monkeypatch, count, source):
    from browser_maal_fixture import deal

    pool, *_ = database
    dublee = count >= 4
    monkeypatch.setattr('marriage.engine.deal_cards', lambda *_: deal(count, dublee))
    service, players, match = await started(pool, 'marriage', count)

    async def view(seat):
        return (await service.state(players[seat]))['snapshot']

    async def move(seat, command, **payload):
        snapshot = await view(seat)
        request = ReliableActionCommand(match_id=match.hex, expected_revision=snapshot['game']['revision'],
                                        command_id=uuid4().hex, command=command, payload=payload)
        await service.act(players[seat], request)
        return request

    for i in range(count):
        phase = (await view(i))['marriage']['public']['declaration_phase_id']
        await move(i, 'DECLARE_TUNNELAS', melds=[], declaration_phase_id=phase)
    for i in range(count):
        await move(i, 'DRAW_CARD', source='stock')
        await move(i, 'DISCARD_CARD', card_id=(await view(i))['marriage']['private']['hand'][-1]['card_id'])

    before = (await view(0))['marriage']['private']
    assert not {'show_initial_melds', 'show_dublees'}.intersection(before['actions']['kinds'])
    with pytest.raises(DurableGameConflict):
        await move(1, 'DRAW_CARD', source=source)
    draw = await move(0, 'DRAW_CARD', source=source)
    service = PublicPlay(pool)
    await service.act(players[0], draw)  # Lost acknowledgement, same command ID.
    state = await service.state(players[0], check_command=draw.command_id)
    assert state['action_confirmed']
    drawn = state['snapshot']['marriage']['private']
    assert len(drawn['hand']) == 22 and 'draw' not in drawn['actions']['kinds']
    assert 'show_initial_melds' in drawn['actions']['kinds']
    assert ('show_dublees' in drawn['actions']['kinds']) == dublee
    with pytest.raises(DurableGameConflict):
        await move(0, 'DRAW_CARD', source=source)
    if dublee:
        groups = [dict(meld_type='dublee', card_ids=[f'D0:{face}', f'D1:{face}'])
                  for face in ('2S', '3S', '4S', '7H', '8H', '2D', '6D')]
        show = await move(0, 'SHOW_DUBLEES', pairs=groups)
    else:
        groups = [dict(meld_type='pure_sequence', card_ids=[f'D0:{r}{s}' for r in (2, 3, 4)]) for s in 'SCH']
        show = await move(0, 'SHOW_INITIAL_MELDS', melds=groups)
    service = PublicPlay(pool)
    await service.act(players[0], show)
    pending = (await view(0))['marriage']['private']
    assert pending['maal'] is None
    assert not {'show_initial_melds', 'show_dublees'}.intersection(pending['actions']['kinds'])
    with pytest.raises(DurableGameConflict):
        await move(0, 'DISCARD_CARD', card_id=groups[0]['card_ids'][0])
    await move(0, 'DISCARD_CARD', card_id=drawn['hand'][-1]['card_id'])
    assert (await view(0))['marriage']['private']['maal']
    assert (await view(1))['marriage']['private']['maal'] is None
