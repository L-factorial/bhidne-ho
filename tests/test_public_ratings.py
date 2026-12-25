from uuid import UUID, uuid4

import pytest

from app.durable_games.public_ratings import START, deltas, record_result, standings, tier
from test_checkpoint_store import database


def test_examples_and_ties():
    ratings = dict.fromkeys(range(4), START)
    def play(kind, points, winners={0}, forfeits=set(), meetings=None):
        return list(deltas(kind, ratings, points, winners, forfeits, meetings or {}).values())
    assert play('callbreak',[214,162,123,-21]) == [15000,5000,-5000,-15000]
    assert play('marriage',[20,10,-10,-20]) == [15000,-2000,-5000,-8000]
    assert play('marriage',[-10,30,5,-25]) == [9000,1000,-2000,-8000]
    assert play('callbreak',[150,150,50,50],{0,1}) == [10000,10000,-10000,-10000]
    assert play('callbreak',[200,150,100,50],{0},{0}) == [-15000,15000,5000,-5000]
    ratings[0] += 200000
    result = play('callbreak',[1,2,3,4],{3})
    assert sum(result) == 0 and result[0] < -15000 and result[3] > 15000
    assert [tier(i) for i in [899,900,1100,1300,1500,1700,2000]] == [
        'bronze','silver','gold','platinum','diamond','master','grandmaster']


@pytest.mark.parametrize('size', range(2,6))
def test_normalized_game_size(size):
    ratings = dict.fromkeys(range(size),START)
    points = list(range(size,0,-1))
    assert deltas('marriage',ratings,points,{0},set(),{})[0] == 15000
    repeated = {(0,p): 3 for p in range(1,size)}
    assert deltas('marriage',ratings,points,{0},set(),repeated)[0] == 7500


async def test_persistent_board_and_periods(database):
    pool,*_ = database
    a,b = UUID(int=1),UUID(int=2)
    async def finish(match):
        async with pool.connection() as db, db.transaction():
            await record_result(db,match,'marriage',[a,b],{a:10,b:-10},{a},set())
    match = uuid4()
    await finish(match)
    await finish(match)
    before = await standings(pool,a,'marriage','all')
    assert before['leaders'] == [] and before['me']['games'] == 1 and before['me']['rating'] == 1015
    for _ in range(9):
        await finish(uuid4())
    all_time = await standings(pool,a,'marriage','all')
    assert all_time['me']['rank'] == 1 and all_time['me']['games'] == 10
    assert all_time['me']['name'] == before['me']['name']
    assert all_time['leaders'][1]['rank'] == 2
    assert str(a) not in str(all_time) and str(b) not in str(all_time)
    assert (await standings(pool,b,'callbreak','all'))['me']['games'] == 0
    await pool.execute("UPDATE public_rating_matches SET completed_at=now()-interval '40 days' WHERE match_id=%s",(match,))
    for period in ('weekly','monthly'):
        board = await standings(pool,a,'marriage',period)
        assert board['me']['games'] == 9
        assert board['me']['gain'] == all_time['me']['rating']-1015
        assert board['leaders'][1]['gain'] == -board['me']['gain']
    await pool.execute("UPDATE users SET suspended_until=now()+interval '1 day' WHERE id=%s",(a,))
    assert (await standings(pool,b,'marriage','all'))['me']['rank'] == 1


async def test_callbreak_finalization_uses_original_accounts(database):
    from app.durable_games.public_play import PublicPlay
    from app.durable_games.public_turns import automatic_move, schedule
    from app.durable_games.view_generation import _projection
    from test_public_play import assert_no_room_ledger, started
    pool, *_ = database
    service, players, match = await started(pool,'callbreak',4)
    await service.exit(players[0],match)
    checkpoint, = await (await pool.execute('SELECT checkpoint FROM public_matches')).fetchone()
    host, game = _projection(checkpoint,{},0)
    for _ in range(1000):
        if game.finished:
            break
        automatic_move(host,game,next(iter(schedule(game,{},set(),0))))
    assert game.finished
    async with pool.connection() as db, db.transaction():
        await service._save(db,game,checkpoint,{})
    assert (await standings(pool,players[0],'callbreak','all'))['me']['rating'] == 985
    assert (await pool.execute('SELECT count(*),sum(delta_milli) FROM public_rating_results')).rows == [(4,0)]
    assert (await service.state(players[2]))['snapshot']['rating'] > 985
    await assert_no_room_ledger(pool)


def test_hatterika_placement_ties_and_table_size():
    for scores, expected in [
        ([27, 13], [15000, -15000]),
        ([20, 20, 0], [7500, 7500, -15000]),
        ([23, 12, 4, 4, -3], [15000, 7500, -3750, -3750, -15000]),
    ]:
        ratings = dict.fromkeys(range(len(scores)), START)
        winners = {i for i, score in enumerate(scores) if score == max(scores)}
        assert list(deltas('hatterika', ratings, scores, winners, set(), {}).values()) == expected
