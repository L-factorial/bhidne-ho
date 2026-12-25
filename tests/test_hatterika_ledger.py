from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.hatterika.game import Seat
from app.hatterika.http import Bid, Change, Tables
from app.hatterika.ledger import room_result
from app.hatterika.social import RoomTable
from app.ledger import InMemoryLedgerStore, LedgerService
from app.ledger.models import CreateSettlement
from app.main import create_app
from test_checkpoint_store import database


class Rooms:
    async def members(self, room):
        return ['a', 'b', 'c', 'd', 'e']

    async def room(self, room):
        return {'name': 'Friends'}


def final_round(users, points):
    return RoomTable(match=uuid4().hex, deck=[1], deadline=9999999999,
                     reveals=[{} for _ in range(14)],
                     seats=[Seat(user=u, points=p, hand=[15]) for u, p in zip(users, points)])


def last_bid(table):
    return Bid(kind='bid', match=table.match, round=15, card=15)


@pytest.mark.parametrize('size', range(2, 6))
def test_per_loser_credit_and_no_settlement_before_finish(size):
    table = final_round('abcde'[:size], [20, 8, 3, 0, -1])
    assert room_result('room', table) is None
    for p in table.seats:
        table.act(p.user, last_bid(table))
    result = room_result('room', table)
    assert [a.amount for a in result.amounts] == [size-1] + [-1]*(size-1)
    assert result.game_id == table.match
    assert room_result('other-room', table).table_id != result.table_id


@pytest.mark.parametrize('scores, bots, expected', [
    ([10, 10, 10], [], {}),
    ([10, 9, 8], [0], {}),
    ([10, 10, 8, 7], [1, 3], {}),
    ([20, 12, 8], [2], {}),
    ([10, 10, 8, 7, 6], [], {'a': 3, 'b': 3, 'c': -2, 'd': -2, 'e': -2}),
])
async def test_memory_timer_skips_entire_games_with_bots(scores, bots, expected):
    tables = Tables()
    table = final_round('abcde', scores)
    for i in bots:
        table.seats[i].bot = True
    table.deadline = 1
    tables.memory['room'] = table
    await tables.tick()
    await tables.tick()
    games = await tables.ledger.room_games('room')
    assert len(games) == int(bool(expected))
    if games:
        assert {a['player_id']: a['amount'] for a in games[0]['amounts']} == expected


async def test_mixed_game_keeps_scores_without_ledger_entry():
    tables = Tables()
    app = SimpleNamespace(rooms=Rooms())
    table = final_round('abc', [25, 10, 5])
    table.seats[2].bot = True
    table.bids['c'] = 15
    tables.memory['room'] = table
    for user in 'ab':
        view = await tables.access(app, 'room', user, last_bid(table))
    assert view['finished'] and view['players'][0]['winner']
    assert [p['total'] for p in view['players']] == [25, 10, 5]
    assert 'ledger_amount' not in view
    assert not await tables.ledger.room_games('room')


async def test_memory_last_bid_rematch_abandon_and_shared_win():
    app = SimpleNamespace(rooms=Rooms())
    ledger = LedgerService(InMemoryLedgerStore(), app.rooms)
    tables = Tables(ledger_store=ledger.store)
    table = final_round('abcd', [15, 15, 7, 3])
    tables.memory['room'] = table
    bid = last_bid(table)
    for user in 'abcd':
        view = await tables.access(app, 'room', user, bid)
    assert view['ledger_amount'] == -2
    assert (await tables.access(app, 'room', 'a', None))['ledger_amount'] == 2
    with pytest.raises(ValueError):
        await tables.access(app, 'room', 'd', bid)
    snapshot = await ledger.snapshot('room', 'a')
    record, = snapshot['tables']
    assert record['game_type'] == 'hatterika' and record['game_count'] == 1
    expected = {(a, b, 1) for a in 'cd' for b in 'ab'}
    for rows in [record['suggested_transfers'], (await ledger.create_settlement('room', 'c',
            CreateSettlement(scope='table', table_id=record['table_id'], idempotency_key='shared')))['transfers']]:
        assert {(r['payer_id'], r['payee_id'], r['amount']) for r in rows} == expected
    again = await tables.access(app, 'room', 'a', Change(kind='start', version=view['version']))
    assert 'ledger_amount' not in again
    await tables.access(app, 'room', 'a', Change(kind='end', version=again['version']))
    assert len(await ledger.store.room_games('room')) == 1


async def test_postgres_last_bid_and_timeout_are_atomic_and_idempotent(database, monkeypatch):
    from app.durable_games.ledger_queries import PostgresLedgerQueries
    pool, _, _, users = database
    tables = Tables(pool)
    table = final_round(users, [15, 15, 7, 3])
    table.bids = {u: 15 for u in users[:3]}
    await pool.execute("INSERT INTO hatterika_tables(room_id,state) VALUES ('room',%s)", (Jsonb(table.model_dump()),))
    bid = last_bid(table)
    original = tables.ledger.record_game_in_transaction

    async def fail_after_insert(conn, result):
        await original(conn, result)
        raise RuntimeError('interrupted')

    with monkeypatch.context() as patch:
        patch.setattr(tables.ledger, 'record_game_in_transaction', fail_after_insert)
        with pytest.raises(RuntimeError, match='interrupted'):
            await tables.access(None, 'room', users[3], bid)
    assert not await tables.ledger.room_games('room')
    assert not (await tables.access(None, 'room', users[3], None))['finished']
    assert (await tables.access(None, 'room', users[3], bid))['ledger_amount'] == -2
    with pytest.raises(ValueError):
        await Tables(pool).access(None, 'room', users[3], bid)
    queries = PostgresLedgerQueries(pool)
    record, = (await queries.snapshot('room', users[0]))['tables']
    assert len(record['suggested_transfers']) == 4
    assert record['games'][0]['game_id'] == table.match
    assert (await queries.pending_rooms(users[0]))['items'][0]['room_id'] == 'room'
    from test_durable_manual_settlement import setup, submit
    _, ingress, executor, fence, *_ = await setup(database)
    _, _, result = await submit(ingress, executor, fence, users[2], 'create-settlement',
                                dict(scope='table', table_id=record['table_id']))
    assert result.outcome['status'] == 'accepted'
    rows = (await pool.execute('SELECT payer_id,payee_id,amount FROM settlement_transfers')).rows
    assert set(rows) == {(UUID(int=i), UUID(int=j), 1) for i in (3, 4) for j in (1, 2)}

    next_game = final_round(users, [10, 30])
    next_game.deadline = 1
    await pool.execute("UPDATE hatterika_tables SET state=%s WHERE room_id='room'", (Jsonb(next_game.model_dump()),))
    await Tables(pool).tick()
    await Tables(pool).tick()
    games = [g for g in await tables.ledger.room_games('room') if g['game_type'] == 'hatterika']
    assert {g['game_id'] for g in games} == {table.match, next_game.match}
    assert {g['table_id'] for g in games} == {record['table_id']}
    assert (await tables.access(None, 'room', users[1], None))['ledger_amount'] == 1


def test_friends_full_matches_feed_the_room_ledger(monkeypatch):
    monkeypatch.setenv('BHIDNE_HO_GAME_RUNTIME_MODE', 'memory')
    monkeypatch.setenv('BHIDNE_HO_GUEST_LOGIN_ENABLED', '1')
    for key in ('DATABASE_URL', 'BHIDNE_HO_DATABASE_URL'):
        monkeypatch.delenv(key, raising=False)
    with TestClient(create_app()) as client:
        accounts = [client.post('/auth/guest', json={}).json() for _ in range(2)]
        a, b = [{'Authorization': 'Bearer ' + u['token']} for u in accounts]
        room = client.post('/rooms', headers=a, json={'name': 'Friends'}).json()['room_id']
        client.post('/rooms/' + room + '/enter', headers=b, json={})
        ledger = '/rooms/' + room + '/ledger'
        path = '/hatterika/' + room
        view = client.get(path, headers=a).json()
        for actor in [a, b]:
            view = client.post(path, headers=actor, json=dict(kind='join', version=view['version'])).json()
        for game in range(2):
            view = client.post(path, headers=a, json=dict(kind='start', version=view['version'])).json()
            # Carry the first 13 cards. The higher bid in round 14 always
            # earns at least 30, so the last prize cannot reverse this lead.
            for n in range(1, 16):
                for i, actor in enumerate([a, b]):
                    card = 29 - n if n >= 14 and game == i else n
                    view = client.post(path, headers=actor, json=dict(
                        kind='bid', match=view['match'], round=n, card=card)).json()
            assert view['finished'] and view['ledger_amount'] == (-1 if game == 0 else 1)
            snapshot = client.get(ledger, headers=a).json()
            record, = snapshot['tables']
            assert record['game_count'] == game + 1
            if game == 0:
                assert record['suggested_transfers'] == [dict(payer_id=accounts[1]['user_id'],
                    payee_id=accounts[0]['user_id'], amount=1)]
            else:
                assert not record['suggested_transfers'] and not snapshot['balances']
