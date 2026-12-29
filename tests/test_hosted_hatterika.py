from uuid import UUID, uuid4

from app.durable_games.checkpoints import capture_checkpoint, decode_checkpoint
from app.durable_games.executor import GameLaneExecutor
from app.durable_games.finalization import MatchFinalizationWorker, project_match
from app.durable_games.recovery import rebuild_hosted_game
from app.durable_games.session_timers import SessionDispatcher
from app.durable_games.view_generation import GenerationClaim, ViewGenerationWorker, projected_view
from test_view_generation import Presence
from app.push.events import action
from app.durable_games.inbox import LaneTarget
from app.durable_games.queries import PostgresHostedQueries
from app.durable_games.table_executor import TableLaneExecutor
from test_creation_executor import create, creation, database, request


async def test_shared_table_bids_recovery_and_rematch(creation):
    pool, checkpoints, fence, users, inbox, _, _ = creation
    host, friend, observer = users[:3]
    outcome = await create(creation, host, request('Family', 'hatterika', 5))
    assert outcome['status'] == 'accepted', outcome
    table_id, match = UUID(outcome['table_id']), outcome['match_id']
    table = await inbox.ensure_lane(LaneTarget(kind='table', room_id='room', table_id=table_id))
    reads = PostgresHostedQueries(pool)

    async def act(actor, command, revision):
        await inbox.enqueue(table, actor, dict(command_id=uuid4().hex, command=command,
            match_id=match, expected_revision=revision, payload={}))
        result = (await TableLaneExecutor(inbox).execute_one(table, fence)).outcome
        assert result['status'] == 'accepted', result
        return result

    assert (await reads.activity(host))['items'][0]['current_user']['is_seated']
    assert (await reads.game_view('room', host))['hatterika']['host']
    await act(friend, 'join-seat', 0)
    await act(host, 'start', 1)
    lane = await inbox.ensure_lane(LaneTarget(kind='game', room_id='room', table_id=table_id, game_id=UUID(match)))
    async def bid(actor, card, number, revision, accepted=True):
        body = dict(command_id=uuid4().hex, command='BID', match_id=match,
                    expected_revision=revision, payload=dict(card=card, round=number))
        await inbox.enqueue(lane, actor, body)
        result = (await GameLaneExecutor(inbox).execute_one(lane, fence)).outcome
        assert result['status'] == ('accepted' if accepted else 'rejected'), result
        assert (await inbox.enqueue(lane, actor, body)).outcome == result

    before_bid = (await checkpoints.load(table_id)).checkpoint['data']['table_revision']
    for number in range(1, 16):
        revision = 2*(number-1)
        await bid(host, number, number, revision)
        if number == 1:
            saved = await checkpoints.load(table_id)
            assert saved.checkpoint['data']['table_revision'] > before_bid
            for recipient, status in [(observer, 'rejected'), (host, 'accepted')]:
                await inbox.enqueue(table, friend, dict(command_id=uuid4().hex, command='send-reaction',
                    match_id=match, expected_revision=before_bid,
                    payload=dict(reaction='clap', recipient_player_id=1, recipient_user_id=recipient)))
                poke = await TableLaneExecutor(inbox).execute_one(table, fence)
                assert poke.outcome['status'] == status, poke.outcome
            assert action(projected_view(saved.checkpoint, host, {})) is None
            assert action(projected_view(saved.checkpoint, friend, {}))[0] == 'bid'
            await bid(host, 2, 1, 0, False)
            await bid(observer, 1, 1, 0, False)
            for viewer in (friend, observer):
                view = await reads.game_view('room', viewer, match_id=match)
                assert view['hatterika']['bid'] is None
                assert view['hatterika']['players'][0]['locked']
                assert bool(view['hatterika']['hand']) == (viewer == friend)
        await bid(friend, 16-number, number, revision)
    saved = await checkpoints.load(table_id)
    assert saved.checkpoint['data']['phase'] == 'COMPLETED'
    result = project_match(decode_checkpoint(saved.checkpoint))
    if result:
        assert result.table_id == table_id.hex and result.game_id == match
    new = await act(host, 'next-match', saved.checkpoint['data']['table_revision'])
    assert new['match_id'] != match
    worker = MatchFinalizationWorker(pool)
    job, = await worker.pending(fence)
    assert await worker.execute(job, fence) == ('projected' if result else 'no_payment')
    assert await worker.execute(job, fence) == 'already_completed'
    match = new['match_id']
    lobby = await reads.game_view('room', host, match_id=match)
    assert lobby['hatterika']['games'] == 1
    assert [p['last'] for p in lobby['hatterika']['players']] == [
        p['points'] for p in saved.checkpoint['data']['engine']['state']['seats']]
    assert [p['total'] for p in lobby['hatterika']['players']] == [
        p['total'] for p in saved.checkpoint['data']['engine']['state']['seats']]
    await act(friend, 'leave-seat', new['revision'])


async def test_shared_invitations_multiple_tables_timeout_and_departure(creation):
    pool, store, fence, users, inbox, _, _ = creation
    host, guest, other = users[:3]
    body = request('First', 'hatterika', 5)
    body['payload'].pop('capacity')
    body['payload'].update(invitees=[guest], notify_room=True)
    first = await create(creation, host, body)
    assert first['status'] == 'accepted', first
    reads = PostgresHostedQueries(pool)
    invitations = (await reads.invitations(guest))['items']
    assert len(invitations) == 1 and invitations[0]['match_id'] == first['match_id']
    assert (await create(creation, host, request('Blocked')))['status'] == 'rejected'
    second = await create(creation, other, request('Second', 'hatterika', 5))
    assert second['status'] == 'accepted' and second['table_id'] != first['table_id']
    assert len((await reads.activity(host))['items']) == 2
    table_id, match = UUID(first['table_id']), first['match_id']
    target = LaneTarget(kind='table', room_id='room', table_id=table_id)
    lane = await inbox.ensure_lane(target)

    async def command(actor, kind, revision, **payload):
        await inbox.enqueue(lane, actor, dict(command_id=uuid4().hex, command=kind,
            match_id=match, expected_revision=revision, payload=payload))
        result = (await TableLaneExecutor(inbox).execute_one(lane, fence)).outcome
        assert result['status'] == 'accepted', result

    await command(guest, 'answer-table-invitation', 0, invitation_id=invitations[0]['id'], accept=True)
    await command(guest, 'join-seat', 1)
    await command(host, 'start', 2)
    game_lane = await inbox.ensure_lane(LaneTarget(kind='game', room_id='room', table_id=table_id, game_id=UUID(match)))
    await inbox.enqueue(game_lane, host, dict(command_id=uuid4().hex, command='BID', match_id=match,
        expected_revision=0, payload=dict(round=1, card=7)))
    assert (await GameLaneExecutor(inbox).execute_one(game_lane, fence)).outcome['status'] == 'accepted'
    saved = await store.load(table_id)
    rebuilt = rebuild_hosted_game(None, saved.checkpoint, receipt_snapshot=saved.receipt_snapshot)
    game = rebuilt.game
    assert list(game.session['turns']) == ['2']
    game.session['turns']['2']['deadline'] = 1.0
    await store.save(capture_checkpoint(game, table_revision=5, invitations=rebuilt.invitations),
                     expected_revision=4, fence=fence)
    assert await SessionDispatcher(inbox).dispatch_one(lane, fence)
    late = dict(command_id=uuid4().hex, command='BID', match_id=match,
                expected_revision=1, payload=dict(round=1, card=12))
    await inbox.enqueue(game_lane, guest, late)
    result = (await GameLaneExecutor(inbox).execute_one(game_lane, fence)).outcome
    assert result['status'] == 'rejected' and 'Turn expired' in result['detail']
    assert (await inbox.enqueue(game_lane, guest, late)).outcome == result
    assert (await TableLaneExecutor(inbox).execute_one(lane, fence)).outcome['status'] == 'accepted'
    view = await reads.game_view('room', host, match_id=match)
    assert view['hatterika']['rounds'][0]['bids'][host] == 7
    assert len(view['session']['required_actions']) == 2
    before = await store.load(table_id)
    await command(guest, 'abandon', 6)
    after = await store.load(table_id)
    worker = ViewGenerationWorker(pool, Presence([host, guest]))
    updates = await worker.generate(GenerationClaim(table_id, 7, 6, uuid4(), before.checkpoint, after.checkpoint))
    assert {f'user-{user}' for user, _ in updates} == {host, guest}
    assert all(event == dict(type='VIEW_RESET', table_id=str(table_id), revision=7) for _, event in updates)
    assert (await reads.game_view('room', host, match_id=match))['status'] == 'ended'
    assert (await create(creation, guest, request('Marriage')))['status'] == 'accepted'
