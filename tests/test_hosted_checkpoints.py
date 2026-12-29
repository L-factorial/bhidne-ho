"""Pure checkpoint recovery must preserve domain facts, not process resources."""
from copy import deepcopy
from dataclasses import replace
import hashlib
import json
from uuid import uuid4

import pytest

from app.durable_games.checkpoints import (
    CheckpointError, canonical_json, capture_checkpoint, decode_checkpoint, restore_table_state,
)
from app.multiplayer.room_service import RoomService
from app.multiplayer.table import SeatOffer
from app.test_games.http import GameAction
from app.test_games.service import HostedGame, TestGameService as GameHost
from callbreak import GameQuery
from flush.queries import player_view as flush_view
from marriage.queries import player_view as marriage_view


class Delivery:
    async def broadcast(self, *args): pass
    async def send_to_room_user(self, *args): pass


async def make_host(kind, count=None):
    count = count or (4 if kind == 'callbreak' else 2)
    rooms = RoomService()
    for i in range(count + 1):
        await rooms.join('room', f'u{i}')
    host = GameHost(rooms, Delivery())
    waiting = await host.create('room', 'u0', count, kind)
    for i in range(1, count):
        await host.join('room', f'u{i}', waiting['match_id'])
    game = host.games['room']
    if kind == 'marriage':
        game.marriage_scoring = replace(game.marriage_scoring, initial_tunnela_declaration=False)
    return host, game


async def start(host, game):
    if game.game_type != 'callbreak':
        await host.table_command('room', 'u0', game.match_id, 'lock')
    await host.start('room', 'u0', game.match_id, **({'rules_revision': 0} if game.game_type == 'flush' else {}))
    from callbreak_test_support import finish_dealer_selection
    finish_dealer_selection(host, game)


async def action(host, game, command, payload=None, user=None):
    state = engine_state(game)
    if user is None:
        if game.game_type == 'callbreak':
            user = game.users[state.current_player - 1]
        else:
            seat = state.config.player_ids[state.current_seat]
            user = (next(u for u, n in game.flush_seats.items() if str(n) == seat)
                    if game.game_type == 'flush' else game.users[int(seat) - 1])
    result = await host.action('room', user, GameAction(match_id=game.match_id, command_id=uuid4().hex,
        expected_revision=state.revision, command=command, payload=payload or {}))
    assert result['action_ack']['status'] == 'accepted', result['action_ack']


def engine_state(game):
    if game.game_type == 'callbreak': return game.state
    target = game.marriage_target if game.game_type == 'marriage' else game.flush_target
    return target.adapter.checkpoint().get_state() if target else None


def resign(value):
    """Exercise semantic validation independently from accidental corruption checks."""
    value['digest'] = hashlib.sha256(canonical_json(value['data']).encode()).hexdigest()
    return value


async def test_multiplayer_flush_show_checkpoint_preserves_partial_reveals():
    from flush import FlushGameEngine
    host, game = await make_host('flush', 3)
    try:
        game.flush_rules = replace(game.flush_rules, minimum_rounds_before_multiplayer_blind_show=0)
        await start(host, game)
        await action(host, game, 'DEAL_CARDS'); await action(host, game, 'SKIP_CUT')
        await action(host, game, 'SHOW'); await action(host, game, 'REVEAL_CARDS')
        state = engine_state(game)
        assert state.pending_show and len(state.revealed_hands) == 2
        decoded = decode_checkpoint(capture_checkpoint(game, table_revision=3))
        assert decoded.engine_state == state
        restored = FlushGameEngine.__new__(FlushGameEngine)
        restored._state = decoded.engine_state
        restored.reveal_cards(state.pending_show.target_id)
        assert len(restored.get_state().round_results) == 1
    finally:
        await host.close()


async def test_concurrent_flush_reveals_preserve_turn_and_retry_receipts():
    import asyncio
    host,game=await make_host('flush',3)
    try:
        await start(host,game)
        await action(host,game,'DEAL_CARDS'); await action(host,game,'SKIP_CUT')
        state=engine_state(game)
        deadline=game.deadline
        commands=[GameAction(match_id=game.match_id,command_id=uuid4().hex,
            expected_revision=state.revision,command='SEE_CARDS',payload={'round_number':state.round_number}) for _ in game.users]
        results=await asyncio.gather(*(host.action('room',user,command) for user,command in zip(game.users,commands)))
        assert all(result['action_ack']['status']=='accepted' for result in results)
        assert engine_state(game).revision==state.revision+3
        assert engine_state(game).current_player_id==state.current_player_id
        assert game.deadline==deadline
        retry=await host.action('room',game.users[0],commands[0])
        assert retry['action_ack']==results[0]['action_ack']
        assert engine_state(game).revision==state.revision+3
        assert all(len(result['flush']['private']['cards'])==3 for result in results)
    finally:
        await host.close()


async def test_old_flush_checkpoint_keeps_multiplayer_show_and_salami_disabled():
    host, game = await make_host('flush', 2)
    try:
        await start(host, game)
        await action(host, game, 'DEAL_CARDS'); await action(host, game, 'SKIP_CUT')
        await action(host, game, 'FOLD')
        record = capture_checkpoint(game, table_revision=3)
        state = record['data']['engine']['state']
        for rules in [record['data']['host']['flush_rules'], state['config']['rules']]:
            for field in ['allow_multiplayer_blind_show', 'minimum_rounds_before_multiplayer_blind_show', 'trial_bonus', 'ace_trial_bonus']:
                rules.pop(field)
        state['settlement'].pop('salami_transfers')
        decoded = decode_checkpoint(resign(record))
        assert decoded.engine_state.config.rules.allow_multiplayer_blind_show is False
        assert decoded.engine_state.config.rules.ace_trial_bonus == 0
        assert decoded.engine_state.settlement.salami_transfers == ()
    finally:
        await host.close()


async def test_flush_salami_settlement_survives_checkpoint_and_host_projection():
    from card_utils import standard_52
    host, game = await make_host('flush', 3)
    try:
        game.flush_rules = replace(game.flush_rules, minimum_rounds_before_multiplayer_blind_show=0)
        await start(host, game)
        await action(host, game, 'DEAL_CARDS'); await action(host, game, 'SKIP_CUT')
        engine = game.flush_target.adapter.checkpoint()
        trial = tuple(c for c in standard_52() if c.rank == 14)[:3]
        rest = tuple(c for c in standard_52() if c not in trial)
        holdings = (rest[:3], trial, rest[3:6])
        engine._state = replace(engine.get_state(), players=tuple(
            replace(p, cards=cards) for p, cards in zip(engine.get_state().players, holdings)), stock=rest[6:])
        await action(host, game, 'SHOW')
        await action(host, game, 'REVEAL_CARDS'); await action(host, game, 'REVEAL_CARDS')
        state = engine_state(game)
        assert {p.player_id: p.amount for p in state.settlement.salami_transfers} == {'1': -1, '2': 2, '3': -1}
        snapshot = await host.snapshot('room', 'u0')
        assert snapshot['flush']['public']['settlement']['salami_transfers']
        assert decode_checkpoint(capture_checkpoint(game, table_revision=3)).engine_state == state
    finally:
        await host.close()


@pytest.mark.parametrize('kind,count', [('callbreak', 4), ('callbreak', 5), ('marriage', 2), ('flush', 2)])
async def test_waiting_and_active_engines_round_trip_without_side_effects(kind, count):
    host, game = await make_host(kind, count)
    try:
        waiting = capture_checkpoint(game, table_revision=1)
        assert decode_checkpoint(json.loads(json.dumps(waiting))).engine_state is None
        await start(host, game)
        commands = {'callbreak': ['SHUFFLE_DECK', 'SKIP_CUT', 'START_DISTRIBUTION'],
                    'marriage': ['DRAW_CARD'], 'flush': ['DEAL_CARDS', 'SKIP_CUT']}
        for command in commands[kind]:
            await action(host, game, command, {'source': 'stock'} if kind == 'marriage' else None)
            before = engine_state(game)
            events_before = deepcopy(game.table.events)
            record = capture_checkpoint(game, table_revision=7)
            decoded = decode_checkpoint(json.loads(json.dumps(record)))
            assert decoded.engine_state == before
            assert engine_state(game) is before
            assert game.table.events == events_before
            assert decoded.record.data.table_revision == 7
        if kind == 'callbreak':
            for seat in before.config.players:
                assert GameQuery(decoded.engine_state).get_player_view(seat) == GameQuery(before).get_player_view(seat)
        else:
            view = marriage_view if kind == 'marriage' else flush_view
            for seat in before.config.player_ids:
                assert view(decoded.engine_state, seat) == view(before, seat)
        # The checkpoint is trusted/private, never a transport projection. Mutating
        # a returned JSON object must not mutate the live host or decoded state.
        record['data']['host']['users'].append('intruder')
        assert 'intruder' not in game.users
        assert 'intruder' not in decoded.record.data.host.users
        assert 'receipts' not in record['data']['host']
        assert 'durable_ownership' not in record['data']['host']
    finally:
        await host.close()


async def test_marriage_terminal_events_keep_their_exact_types():
    host, game = await make_host('marriage')
    try:
        await start(host, game)
        await action(host, game, 'FOLD', user='u1')
        before = engine_state(game)
        record = capture_checkpoint(game, table_revision=2)
        restored = decode_checkpoint(record).engine_state
        assert restored == before
        assert [type(e) for e in restored.history] == [type(e) for e in before.history]
        assert 'PlayerFolded' in record['data']['engine']['history_types']
        bad = deepcopy(record)
        i = bad['data']['engine']['history_types'].index('PlayerFolded')
        bad['data']['engine']['history_types'][i] = 'PlayerSawMaal'
        with pytest.raises(CheckpointError): decode_checkpoint(resign(bad))
    finally:
        await host.close()


def test_lobby_checkpoint_preserves_offers_votes_invitations_and_empty_seats():
    game = HostedGame('room', 4, ['u0', 'u1', 'u2', 'u3'])
    game.table.next_seats = ['u0', None, 'u2', None]
    game.table.queue = ['u4', 'u5']
    game.departed = {'u1', 'u3'}
    game.table.releases = {2: 'u1', 4: 'u3'}
    offer = SeatOffer(uuid4().hex, game.match_id, 2, 'u1', 'u4', 100.0, 130.0)
    game.table.offers[offer.offer_id] = offer
    game.table.emit('SEAT_OFFERED', offer_id=offer.offer_id)
    game.table.published_sequence = 1
    game.rule_proposal = {'id': uuid4().hex, 'match_id': game.match_id, 'voters': list(game.users),
                          'accepted': ['u0'], 'status': 'PENDING', 'proposed': {'weak_hand_enabled': False}}
    invitation = {'id': uuid4().hex, 'room_id': 'room', 'match_id': game.match_id,
                  'recipient_id': 'u5', 'status': 'accepted'}
    record = capture_checkpoint(game, table_revision=9, invitations=[invitation])
    decoded = decode_checkpoint(record).record.data
    assert decoded.table.next_seat_count == 4
    assert [(p.user_id, p.seat, p.queue_position) for p in decoded.positions] == [
        ('u0', 1, None), ('u2', 3, None), ('u4', None, 1), ('u5', None, 2)]
    assert decoded.table.releases == {'2': 'u1', '4': 'u3'}
    assert decoded.table.offers[0].expires_at == 130.0
    assert decoded.host.rule_proposal == game.rule_proposal
    assert decoded.invitations[0] == invitation
    assert capture_checkpoint(game, table_revision=9, invitations=[invitation]) == record
    restored_table = restore_table_state(decode_checkpoint(record))
    assert restored_table == game.table
    restored_table.offers[offer.offer_id].status = 'ACCEPTED'
    assert game.table.offers[offer.offer_id].status == 'PENDING'
    game.ended = True
    game.table.phase = 'ENDED'
    retired = decode_checkpoint(capture_checkpoint(game, table_revision=10))
    assert not any(p.seat for p in retired.record.data.positions)
    assert restore_table_state(retired) == game.table


async def test_flush_sparse_seat_ids_and_between_round_replacement_survive():
    host, game = await make_host('flush')
    try:
        # Two occupied seats; IDs are historical and not bounded by capacity.
        game.flush_seats = {'u0': 1, 'u1': 8}
        await start(host, game)
        for command in ('DEAL_CARDS', 'SKIP_CUT', 'FOLD'):
            await action(host, game, command)
        assert engine_state(game).status.value == 'finished'
        # The engine still holds this round's roster as the next one forms.
        await host._release_seat(game, 'u1')
        host._seat_user(game, 'u2')
        original = engine_state(game)
        value = capture_checkpoint(game, table_revision=5)
        decoded = decode_checkpoint(value)
        assert decoded.engine_state == original
        assert decoded.record.data.host.users == ('u0', 'u2')
        assert dict(decoded.record.data.host.flush_seats) == {'u0': 1, 'u1': 8, 'u2': 9}
        assert [p.seat for p in decoded.record.data.positions] == [1, 9]
        assert restore_table_state(decoded) == game.table
    finally:
        await host.close()


@pytest.mark.parametrize('corrupt', [
    lambda d: d.update(schema_version=2),
    lambda d: d.update(schema_version=True),
    lambda d: d['data'].update(unknown=True),
    lambda d: d['data']['positions'].append(deepcopy(d['data']['positions'][0])),
    lambda d: d['data']['positions'][0].update(queue_position=1),
    lambda d: d['data']['positions'][0].update(seat=99),
    lambda d: d['data']['table'].update(published_sequence=10),
    lambda d: d['data'].update(phase='STARTED'),
])
def test_bad_versions_positions_or_table_history_are_rejected(corrupt):
    value = capture_checkpoint(HostedGame('room', 4, ['u0']), table_revision=0)
    corrupt(value)
    with pytest.raises(CheckpointError): decode_checkpoint(resign(value))


def test_digest_and_unconverted_deadline_are_rejected():
    game = HostedGame('room', 4, ['u0'])
    value = capture_checkpoint(game, table_revision=0)
    value['data']['name'] = 'Changed'
    with pytest.raises(CheckpointError, match='digest'): decode_checkpoint(value)
    game.deadline = 123.0
    with pytest.raises(CheckpointError, match='absolute scheduled action'):
        capture_checkpoint(game, table_revision=0)


@pytest.mark.parametrize('kind', ['callbreak', 'marriage', 'flush'])
async def test_corrupt_revision_or_roster_rejected_even_with_valid_digest(kind):
    host, game = await make_host(kind)
    try:
        await start(host, game)
        value = capture_checkpoint(game, table_revision=1)
        value['data']['engine']['revision'] += 1
        with pytest.raises(CheckpointError): decode_checkpoint(resign(value))
        value = capture_checkpoint(game, table_revision=1)
        value['data']['host']['users'].pop()
        with pytest.raises(CheckpointError): decode_checkpoint(resign(value))
    finally:
        await host.close()


async def test_legacy_flush_rules_decode_with_additive_defaults_only():
    host, game = await make_host('flush')
    try:
        await start(host, game)
        record = capture_checkpoint(game, table_revision=2)
        for rules in [record['data']['host']['flush_rules'], record['data']['engine']['state']['config']['rules']]:
            rules.pop('require_minimum_bets_by_everyone')
            rules.pop('minimum_bets_before_show')
        decoded = decode_checkpoint(resign(record))
        assert decoded.engine_state.config.rules.require_minimum_bets_by_everyone is False
        assert decoded.engine_state.config.rules.minimum_bets_before_show == 3
        corrupt = deepcopy(record)
        corrupt['data']['engine']['state']['config']['rules']['unknown_rule'] = True
        with pytest.raises(CheckpointError): decode_checkpoint(resign(corrupt))
    finally:
        await host.close()


async def test_legacy_prepaid_side_show_recovers_without_charging_twice():
    from flush import FlushGameEngine, validate_game_state
    host, game = await make_host('flush', 3)
    try:
        game.flush_rules = replace(game.flush_rules, minimum_bet_rounds_before_side_show=0)
        await start(host, game)
        await action(host, game, 'DEAL_CARDS')
        await action(host, game, 'SKIP_CUT')
        for _ in range(3):
            await action(host, game, 'SEE_CARDS')
            await action(host, game, 'BET', {'amount': 2})
        await action(host, game, 'REQUEST_SIDE_SHOW')
        record = capture_checkpoint(game, table_revision=2)
        state = record['data']['engine']['state']
        request = state['pending_side_show']
        requester, target = request['requester_id'], request['target_id']
        request.pop('accepted'); request.pop('prepaid')
        state['pot'] += 2
        player = next(p for p in state['players'] if p['player_id'] == requester)
        player['total_contribution'] += 2; player['turn_bet_count'] += 1
        next(e for e in state['history'] if e['kind'] == 'SIDE_SHOW_REQUESTED')['amount'] = 2
        decoded = decode_checkpoint(resign(record))
        recovered = FlushGameEngine.__new__(FlushGameEngine)
        recovered._state = decoded.engine_state
        before = recovered.get_state().pot
        assert recovered.get_state().pending_side_show.prepaid
        recovered.accept_side_show(target)
        recovered.reveal_side_show(requester)
        assert recovered.get_state().pot == before
        validate_game_state(recovered.get_state())
    finally:
        await host.close()


async def test_accepted_side_show_checkpoint_restores_the_requesters_reveal_turn():
    host, game = await make_host('flush', 3)
    try:
        game.flush_rules = replace(game.flush_rules, minimum_bet_rounds_before_side_show=0)
        await start(host, game)
        for command in ('DEAL_CARDS', 'SKIP_CUT'):
            await action(host, game, command)
        for _ in range(3):
            await action(host, game, 'SEE_CARDS')
            await action(host, game, 'BET', {'amount': 2})
        await action(host, game, 'REQUEST_SIDE_SHOW')
        await action(host, game, 'ACCEPT_SIDE_SHOW')
        before = engine_state(game)
        restored = decode_checkpoint(capture_checkpoint(game, table_revision=2)).engine_state
        assert restored == before
        assert flush_view(restored, restored.pending_side_show.requester_id).actions.kinds == ('reveal_side_show',)
    finally:
        await host.close()
