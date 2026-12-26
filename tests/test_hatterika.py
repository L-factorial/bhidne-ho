from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.hatterika.game import CARDS, PRIZES, Table
from app.hatterika.http import Bid, Change, Tables
from app.main import create_app
from test_checkpoint_store import database


def change(table, user, kind):
    table.act(user, Change(kind=kind, version=table.version))


def start(n):
    game = Table()
    for i in range(n):
        change(game, str(i), 'join')
    change(game, '0', 'start')
    assert sorted(game.deck) == sorted(PRIZES)
    return game


def play(game, *cards):
    for i, card in enumerate(cards):
        game.act(str(i), Bid(kind='bid', match=game.match, round=len(game.reveals)+1, card=card))


@pytest.mark.parametrize('count', range(2, 6))
def test_full_game(count):
    game = start(count)
    for card in CARDS:
        play(game, *([card]*count))
        assert all(card not in p.hand for p in game.seats)
    view = game.view('0')
    assert view['finished'] and view['carry'] == 0 and view['games'] == 1
    assert all(p['winner'] and not p['total'] for p in view['players'])


@pytest.mark.parametrize('prizes, bids, recipient, net', [
    ((10, -3, -1), (15, 15, 15, 8, 4), '3', 6),
    ((-5, 2, 1), (1, 1, 1, 8, 4), '4', -2),
])
def test_consecutive_clashes_use_combined_sign(prizes, bids, recipient, net):
    game = start(5)
    game.deck = [p for p in PRIZES if p not in prizes] + list(reversed(prizes))
    play(game, 6, 6, 7, 7, 7)
    assert game.carry == prizes[0]
    play(game, 9, 9, 9, 10, 10)
    assert game.carry == sum(prizes[:2])
    assert all(p.points == 0 for p in game.seats)
    play(game, *bids)
    assert game.carry == 0
    assert game.reveals[-1]['recipient'] == recipient
    for seat, card in zip(game.seats, bids):
        assert seat.points == (net if seat.user == recipient else 0)
        assert card not in seat.hand and len(seat.hand) == 12
        with pytest.raises(ValueError, match='card unavailable'):
            game.act(seat.user, Bid(kind='bid', match=game.match, round=4, card=card))


def test_final_clash_discards_carry_without_changing_earned_scores():
    game = start(2)
    game.deck = sorted(PRIZES, reverse=True)
    play(game, 1, 2)
    play(game, 2, 1)
    earned = [p.points for p in game.seats]
    assert earned == [-5, -4]
    for card in range(3, 16):
        play(game, card, card)
    assert game.reveals[-1]['value'] == sum(PRIZES) - sum(earned)
    assert game.reveals[-1]['recipient'] is None and game.carry == 0
    assert [p.total for p in game.seats] == earned
    assert all(not p.hand for p in game.seats)


def test_cancellation_carry_and_negative():
    game = start(5)
    game.deck[-5:] = [-2, 2, -4, -5, 3]
    play(game, 8, 8, 8, 2, 2)
    assert game.carry == 3
    play(game, 1, 1, 3, 4, 5)
    assert game.seats[2].points == -2
    play(game, 2, 2, 4, 6, 7)
    assert game.seats[2].points == -6
    play(game, 9, 9, 9, 9, 9)
    play(game, 3, 4, 5, 7, 8)
    assert game.carry == 0 and game.reveals[-1]['recipient'] is None


def test_positive_ties_and_stale_bid():
    game = start(4)
    game.deck[-1] = 8
    play(game, 15, 15, 12, 1)
    assert game.seats[2].points == 8
    for round_id, card in [(1, 2), (2, 15)]:
        with pytest.raises(ValueError):
            game.act('0', Bid(kind='bid', match=game.match, round=round_id, card=card))


def test_room_bids(monkeypatch):
    monkeypatch.setenv('BHIDNE_HO_GAME_RUNTIME_MODE', 'memory')
    monkeypatch.setenv('BHIDNE_HO_GUEST_LOGIN_ENABLED', '1')
    for key in ('DATABASE_URL', 'BHIDNE_HO_DATABASE_URL'):
        monkeypatch.delenv(key, raising=False)
    with TestClient(create_app()) as client:
        a, b = [{'Authorization': 'Bearer '+client.post('/auth/guest', json={}).json()['token']} for _ in range(2)]
        room = client.post('/rooms', headers=a, json={'name':'Friends'}).json()['room_id']
        url = '/hatterika/'+room
        assert client.get(url, headers=b).status_code == 403
        client.post('/rooms/'+room+'/enter', headers=b, json={})
        def act(headers, kind):
            v = client.get(url, headers=headers).json()['version']
            return client.post(url, headers=headers, json=dict(kind=kind, version=v))
        assert act(a, 'join').is_success and act(b, 'join').is_success
        hosted = '/test-games/' + room
        create = dict(game_type='marriage', player_count=2)
        assert client.post(hosted, headers=a, json=create).status_code == 409
        assert act(b, 'start').status_code == 409
        match = act(a, 'start').json()['match']
        body = dict(kind='bid', match=match, round=1, card=13)
        assert client.post(url, headers=a, json={**body,'user':'fake'}).status_code == 422
        assert client.post(url, headers=a, json=body).json()['bid'] == 13
        assert client.post(url, headers=a, json=body).status_code == 409
        view = client.get(url, headers=b).json()
        assert view['players'][0]['locked'] and view['bid'] is None
        assert 'bids' not in view and 'deck' not in view and not view['rounds']
        assert 'hand' not in view['players'][0]
        view = client.post(url, headers=b, json={**body,'card':5}).json()
        assert sorted(view['rounds'][0]['bids'].values()) == [5, 13]
        assert 5 not in view['hand']
        social = dict(match=match, event=dict(kind='poke', recipient_player_id=2,
                                              reaction='punchline', text='Nice play'))
        poke = client.post(url+'/social', headers=a, json=social)
        assert poke.is_success and poke.json()['text'] == 'Nice play'
        assert client.get(url, headers=b).json()['social'] == [poke.json()]
        assert act(a, 'end').is_success
        new_game = act(a, 'start').json()
        assert new_game['match'] != match and new_game['social'] == []
        assert client.post(url+'/social', headers=a, json=social).status_code == 403
        assert act(a, 'leave').is_success
        lobby = client.post(hosted, headers=a, json=create).json()
        assert client.get(url, headers=a).json()['seated_elsewhere']
        assert act(a, 'join').status_code == 409
        assert client.post(hosted+'/end', headers=a, json={'match_id':lobby['match_id']}).is_success
        assert act(a, 'join').is_success


async def test_shared_storage(database):
    pool, _, _, users = database
    async def act(user, action=None):
        return await Tables(pool).access(None, 'room', user, action)
    version = ''
    for user, kind in [(users[0],'join'), (users[1],'join'), (users[0],'start')]:
        view = await act(user, Change(kind=kind, version=version))
        version = view['version']
    await act(users[0], Bid(kind='bid', match=view['match'], round=1, card=5))
    assert (await act(users[0]))['bid'] == 5
    assert (await act(users[1]))['bid'] is None
    await pool.execute('DELETE FROM room_memberships WHERE user_id=%s', (UUID(int=1),))
    remaining = await act(users[1])
    assert remaining['host'] and not remaining['match'] and remaining['hand'] == []
    assert len(remaining['players']) == 1
    await pool.execute('DELETE FROM room_memberships WHERE user_id=%s', (UUID(int=2),))
    assert not (await act(users[2]))['players']


def test_completed_totals_rematch_and_abandon():
    game = start(2)
    for _ in range(2):
        old_match = game.match
        # Both use every card, but in opposite order. The eighth card ties.
        game.deck = list(PRIZES)
        for card in CARDS:
            play(game, card, 16-card)
        assert sum(p.points for p in game.seats) == sum(PRIZES)
        assert sum(p.total for p in game.seats) == game.games * sum(PRIZES)
        assert all(p.last == p.points for p in game.seats)
        change(game,'0','start')
        assert all(not p.points and p.total == game.games*p.last for p in game.seats)
        with pytest.raises(ValueError):
            game.act('0', Bid(kind='bid', match=old_match, round=1, card=1))
    play(game, 1, 2)
    change(game, '0', 'end')
    assert game.games == 2 and sum(p.total for p in game.seats) == 80


def test_bot_commitments_and_capacity():
    game = Table()
    change(game, 'human', 'join')
    for _ in range(4):
        change(game, 'human', 'bot')
    with pytest.raises(ValueError):
        change(game, 'extra', 'join')
    change(game, 'human', 'start')
    for card in CARDS:
        assert len(game.bids) == 4
        assert game.view('human')['bid'] is None
        game.act('human', Bid(kind='bid', match=game.match, round=card, card=card))
    for p in game.seats:
        assert sorted(r['bids'][p.user] for r in game.reveals) == list(CARDS)


async def test_distributed_room_access(database):
    from test_distributed_platform import application
    pool = database[0]
    async with application(pool, guest_login_enabled=True) as (client, app, server):
        account = (await client.post('/auth/guest', json={'display_name': 'Maya'})).json()
        headers = {'Authorization': 'Bearer '+account['token']}
        assert (await client.get('/hatterika/room', headers=headers)).status_code == 403
        await pool.execute("INSERT INTO room_memberships(room_id,user_id) VALUES ('room',%s)",
                           (UUID(account['user_id'][5:]),))
        joined = await client.post('/hatterika/room', headers=headers, json={'kind':'join','version':''})
        assert joined.status_code == 200, joined.text
        assert joined.json()['players'][0]['name'] == 'Maya'
        assert 'no-store' in joined.headers['cache-control']


async def test_room_invitations_and_return_to_seat(database):
    from test_distributed_platform import application, signup
    pool = database[0]
    async with application(pool) as (client, app, server):
        host, a = await signup(client, 'host_cards')
        guest, b = await signup(client, 'guest_cards')
        other, c = await signup(client, 'other_cards')
        await pool.execute("INSERT INTO room_memberships(room_id,user_id) VALUES ('room',%s)",
                           (UUID(host['user_id'][5:]),))
        url = '/hatterika/room'
        async def listing(headers):
            response = await client.get('/hatterika', headers=headers)
            assert response.is_success, response.text
            return response.json()

        from app.player_blocks.service import BlockService
        await BlockService(pool).set(guest['user_id'], host['user_id'], True)
        create = dict(kind='join', version='', invitees=[guest['user_id']])
        assert (await client.post(url, headers=a, json=create)).status_code == 403
        assert await listing(a) == await listing(b) == []
        await BlockService(pool).set(guest['user_id'], host['user_id'], False)
        first = await client.post(url, headers=a, json=create)
        assert first.is_success, first.text
        assert 'invites' not in first.json()
        assert await listing(a) == [dict(room_id='room', name='Room', seated=True, leave_version=first.json()['version'])]
        assert await listing(b) == [dict(room_id='room', name='Room', seated=False)]
        assert await listing(c) == []
        assert (await client.get(url, headers=b)).status_code == 403
        version = first.json()['version']
        invite = dict(kind='invite', version=version, invitees=[other['user_id']])
        assert (await client.post(url, headers=a, json=invite)).is_success
        assert await listing(c) == await listing(b)
        await BlockService(pool).set(other['user_id'], host['user_id'], True)
        assert await listing(c) == []
        assert (await client.post(url, headers=a, json=invite)).status_code == 403
        await BlockService(pool).set(other['user_id'], host['user_id'], False)
        assert await listing(c) == []
        assert (await client.post(url, headers=a, json=invite)).is_success
        assert await listing(c) == await listing(b)
        await pool.execute("INSERT INTO room_memberships(room_id,user_id) VALUES ('room',%s)",
                           (UUID(guest['user_id'][5:]),))
        assert (await client.post(url, headers=b, json=invite)).status_code == 409
        joined = await client.post(url, headers=b, json=dict(kind='join', version=version))
        assert joined.is_success
        assert await listing(b) == await listing(a)
        leave_version = (await listing(a))[0]['leave_version']
        left = await client.post(url, headers=a, json=dict(kind='leave', version=leave_version))
        assert left.is_success and await listing(a) == [] and await listing(c) == []
        rejoined = await client.post(url, headers=a, json=dict(kind='join', version=left.json()['version']))
        assert rejoined.is_success
        version = rejoined.json()['version']
        assert (await client.post(url, headers=b, json=dict(invite, version=version))).is_success
        assert await listing(c)
        end = dict(kind='end', version=version)
        assert (await client.post(url, headers=a, json=end)).status_code == 409
        assert (await client.post(url, headers=b, json=dict(end, version=left.json()['version']))).status_code == 409
        assert (await client.post(url, headers=b, json=end)).is_success
        assert await listing(a) == await listing(b) == await listing(c) == []
        fresh = await client.post(url, headers=a, json=dict(kind='join', version=''))
        assert fresh.is_success and fresh.json()['host'] and len(fresh.json()['players']) == 1


async def test_private_match_social(database):
    from test_distributed_platform import application, signup
    from app.player_blocks.service import BlockService
    pool = database[0]
    async with application(pool) as (client, app, server):
        accounts = [await signup(client, name) for name in ('maya_cards', 'ravi_cards', 'viewer_cards')]
        for account, _ in accounts:
            await pool.execute("INSERT INTO room_memberships(room_id,user_id) VALUES ('room',%s)",
                               (UUID(account['user_id'][5:]),))
        (maya, a), (ravi, b), (_, spectator) = accounts
        url = '/hatterika/room'
        version = ''
        for headers, kind in [(a, 'join'), (b, 'join'), (a, 'bot'), (a, 'start')]:
            response = await client.post(url, headers=headers, json=dict(kind=kind, version=version))
            assert response.is_success, response.text
            version = response.json()['version']
        match = response.json()['match']

        async def send(headers, event, game=match):
            return await client.post(url + '/social', headers=headers, json=dict(match=game, event=event))

        chat = dict(kind='chat', text='Ready to play?')
        poke = dict(kind='poke', recipient_player_id=2, reaction='love')
        assert (await send(spectator, chat)).status_code == 403
        assert (await send(a, chat, 'a'*32)).status_code == 403
        assert (await send(a, dict(chat, sender_id=ravi['user_id']))).status_code == 422
        assert (await send(a, dict(chat, text='  '))).status_code == 422
        for seat in (1, 3, 4):
            assert (await send(a, dict(poke, recipient_player_id=seat))).status_code == 409
        message = await send(a, chat)
        assert message.is_success, message.text
        assert message.json()['sender_id'] == maya['user_id']
        assert (await send(a, chat)).status_code == 429
        reaction = await send(a, poke)
        assert reaction.is_success, reaction.text
        assert reaction.json()['recipient_id'] == ravi['user_id']
        assert 'social' not in (await client.get(url, headers=spectator)).json()
        view = (await client.get(url, headers=b)).json()
        assert view['version'] == version
        assert view['social'] == [message.json(), reaction.json()]
        cached = url + '?social_tag=' + view['social_tag']
        assert 'social' not in (await client.get(cached, headers=b)).json()
        await BlockService(pool).set(ravi['user_id'], maya['user_id'], True)
        assert (await client.get(cached, headers=b)).json()['social'] == []
        assert (await send(b, dict(poke, recipient_player_id=1))).status_code == 403
        # Neither a social write nor a block interrupts a pending simultaneous bid.
        bid = dict(kind='bid', match=match, round=1, card=13)
        assert (await client.post(url, headers=a, json=bid)).json()['bid'] == 13
        assert (await client.get(url, headers=b)).json()['bid'] is None


async def test_room_seat_blocks_all_public_queues_and_other_rooms_until_release(database):
    from uuid import uuid4
    from fastapi import HTTPException
    from app.durable_games.public_play import PublicPlay
    from app.durable_games.table_executor import TableLaneExecutor

    pool, _, _, users = database
    tables, public = Tables(pool), PublicPlay(pool)
    player = UUID(int=1)
    await pool.execute("INSERT INTO rooms(id,creator_id,name,visibility) VALUES ('other',%s,'Other','private')", (player,))
    await pool.execute("INSERT INTO room_memberships(room_id,user_id) VALUES ('other',%s)", (player,))

    async def act(kind, room='room'):
        view = await tables.access(None, room, users[0], None)
        return await tables.access(None, room, users[0], Change(kind=kind, version=view['version']))

    await act('join')
    assert (await public.state(player))['seated_elsewhere']
    for queue in public.queues.values():
        assert await queue.join(player, uuid4()) is None
    assert await TableLaneExecutor._occupied(pool, users[0], uuid4())
    with pytest.raises(HTTPException) as error:
        await act('join', 'other')
    assert error.value.status_code == 409
    await act('bot')
    await act('start')
    await act('end')
    assert not (await public.state(player))['seated_elsewhere']
    await act('join', 'other')
    with pytest.raises(HTTPException):
        await act('start')
    await act('leave', 'other')
    await act('start')
    await act('leave')
    assert await public.queues['hatterika'].join(player, uuid4())


async def test_public_and_hosted_seats_block_hatterika_until_exit(database):
    from fastapi import HTTPException
    from app.durable_games.checkpoints import capture_checkpoint
    from test_public_play import started
    from test_checkpoint_store import host_game

    pool, store, fence, users = database
    tables = Tables(pool)
    public, players, match = await started(pool, 'hatterika', 2)
    join = Change(kind='join', version='')
    with pytest.raises(HTTPException) as error:
        await tables.access(None, 'room', users[0], join)
    assert error.value.detail['code'] == 'PLAYER_ALREADY_AT_TABLE'
    await public.exit(players[0], match)
    assert (await tables.access(None, 'room', users[0], join))['seated']
    host, game = await host_game(users[2:], 'marriage', started=False)
    try:
        await store.save(capture_checkpoint(game, table_revision=0), expected_revision=None, fence=fence)
        view = await tables.access(None, 'room', users[2], None)
        with pytest.raises(HTTPException):
            await tables.access(None, 'room', users[2], Change(kind='join', version=view['version']))
        assert (await public.state(UUID(int=3)))['seated_elsewhere']
    finally:
        await host.close()


async def test_ready_public_match_rechecks_room_seat(database):
    from uuid import uuid4
    from app.durable_games.public_play import PublicPlay
    pool, _, _, users = database
    public = PublicPlay(pool)
    queue = public.queues['hatterika']
    for i in (1,2):
        await queue.join(UUID(int=i), uuid4())
    for i in (1,2):
        player = UUID(int=i)
        await queue.respond(player, (await public.state(player))['offer_id'], accept=True)
    await pool.execute('UPDATE matchmaking_batches SET expires_at=now()')
    await queue.tick()
    assert (await public.state(UUID(int=1)))['status'] == 'starting'
    await Tables(pool).access(None, 'room', users[0], Change(kind='join',version=''))
    await public.tick()
    await queue.tick()
    assert (await public.state(UUID(int=1)))['status'] == 'idle'
    assert (await public.state(UUID(int=2)))['status'] == 'queued'
    assert not (await pool.execute('SELECT * FROM public_participants')).rows


async def test_room_clocks_do_not_extend_for_reads_chat_or_partial_bids():
    from app.hatterika.social import RoomTable, Social

    table = RoomTable()
    async def act(user, kind, now):
        await table.apply('room', user, Change(kind=kind, version=table.version), now=now)

    await act('a', 'join', 100)
    assert table.deadline == 1900
    await act('b', 'join', 101)
    assert table.deadline == 1901
    await act('a', 'bot', 102)
    await act('a', 'start', 103)
    assert table.deadline == 163
    bot = table.seats[-1].user
    locked = table.bids[bot]
    await table.apply('room', 'a', Bid(kind='bid', match=table.match, round=1, card=8), now=158)
    await table.apply('room', 'a', Social(match=table.match, event={'kind':'chat','text':'Hello'}), now=159)
    table.project('b')
    table.tick(162.99)
    assert table.deadline == 163 and not table.reveals
    with pytest.raises(ValueError, match='Table changed'):
        await table.apply('room', 'b', Bid(kind='bid', match=table.match, round=1, card=9), now=163)
    table.tick(163)
    assert table.deadline == 223
    bids = table.reveals[0]['bids']
    assert bids['a'] == 8 and bids[bot] == locked and bids['b'] not in table.seat('b').hand
    table.tick(163)
    assert len(table.reveals) == 1
    for i in range(14):
        table.tick(table.deadline)
    assert table.games == 1 and not table.deck and table.deadline == 163 + 14*60 + 1800
    totals = [p.total for p in table.seats]
    table.tick(table.deadline)
    assert not table.match and table.deadline is None and all(p.released for p in table.seats)
    assert [p.total for p in table.seats] == totals
    await act('a', 'start', 3000)
    assert table.deadline == 3060 and not any(p.released for p in table.seats)
    await act('a', 'end', 3001)
    assert table.deadline is None


async def test_hatterika_worker_recovers_legacy_seats_and_expires_without_reads(database):
    pool, _, _, users = database
    tables = Tables(pool)
    async def act(user, kind, version):
        return await tables.access(None, 'room', user, Change(kind=kind, version=version))
    async def expire():
        await pool.execute("""UPDATE hatterika_tables SET state=jsonb_set(state,'{deadline}','1')""")
        await Tables(pool).tick()

    lobby = await act(users[0], 'join', '')
    assert 1799000 <= lobby['remaining_ms'] <= 1800000
    await pool.execute("UPDATE hatterika_tables SET state=state-'deadline'")
    await tables.tick()
    assert (await tables.access(None, 'room', users[0], None))['remaining_ms'] > 1790000
    await expire()
    assert not await tables.occupied(users[0])
    idle = await tables.access(None, 'room', users[0], None)
    assert 'remaining_ms' not in idle
    assert not idle['players'] and not idle['seated']
    joined = await act(users[1], 'join', idle['version'])
    assert joined['host'] and len(joined['players']) == 1
    joined = await act(users[0], 'join', joined['version'])
    started = await act(users[1], 'start', joined['version'])
    assert started['remaining_ms'] == 60000
    with pytest.raises(ValueError, match='Table changed'):
        await act(users[0], 'leave', joined['version'])
    await tables.access(None, 'room', users[0], Bid(kind='bid', match=started['match'], round=1, card=7))
    await expire()
    await tables.tick()
    view = await tables.access(None, 'room', users[0], None)
    assert len(view['rounds']) == 1 and view['rounds'][0]['bids'][users[0]] == 7
    assert await tables.occupied(users[0])


async def test_expired_unplayed_roster_cannot_keep_previous_host(database):
    pool, _, _, users = database
    tables = Tables(pool)
    first = await tables.access(None, 'room', users[0], Change(kind='join', version=''))
    await pool.execute("""UPDATE hatterika_tables SET state=jsonb_set(
        jsonb_set(state,'{seats,0,released}','true'),'{deadline}','null') WHERE room_id='room'""")
    idle = await tables.access(None, 'room', users[1], None)
    assert not idle['players'] and idle['version'] == first['version']
    fresh = await tables.access(None, 'room', users[1], Change(kind='join', version=idle['version']))
    assert fresh['host'] and len(fresh['players']) == 1
    assert not await tables.occupied(users[0])
