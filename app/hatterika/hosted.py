"""Hatterika engine adapter for shared Friends & Family tables."""
from random import SystemRandom
from types import SimpleNamespace
from typing import Literal

from app.games.base import GameCommandRejected
from app.runtime.command_runtime import CommandAccessError
from .game import CARDS, PRIZES, Seat, Table
from .ledger import room_result


class HostedBids(Table):
    revision: int = 0
    status: Literal['playing', 'finished'] = 'playing'

    def commit(self, user, card):
        self.act(user, SimpleNamespace(kind='bid', match=self.match, round=len(self.reveals)+1, card=card))
        self.revision += 1
        if not self.deck:
            self.status = 'finished'

    def timeout(self):
        for seat in self.seats:
            if seat.user not in self.bids:
                self.bids[seat.user] = SystemRandom().choice(seat.hand)
        self._reveal()
        self.revision += 1
        if not self.deck:
            self.status = 'finished'

    def validate_roster(self, users, match):
        if (self.match != match or not 2 <= len(users) <= 5 or [p.user for p in self.seats] != list(users)
                or any(p.bot or p.released for p in self.seats)
                or any(set(r['bids']) != set(users) for r in self.reveals)
                or sorted(self.deck + [r['card'] for r in self.reveals]) != sorted(PRIZES)
                or (self.status == 'finished') != (not self.deck)
                or not set(self.bids) < set(users) or (not self.deck and self.bids)):
            raise ValueError('Invalid Hatterika roster or round.')
        for seat in self.seats:
            if (sorted(seat.hand + [r['bids'][seat.user] for r in self.reveals]) != list(CARDS)
                    or (seat.user in self.bids and self.bids[seat.user] not in seat.hand)):
                raise ValueError('Invalid Hatterika hand.')


def roster(game):
    seats = []
    for user in game.users:
        total, last = game.hatterika_scores.get(user, (0, 0))
        seats.append(Seat(user=user, total=total, last=last))
    games = sum(event['event'] == 'NEXT_MATCH_READY' for event in game.table.events)
    return HostedBids(version=game.match_id, seats=seats, games=games)


def start(game):
    state = roster(game)
    state.act(game.users[0], SimpleNamespace(kind='start', version=state.version))
    state.match = game.match_id
    state.version = game.match_id
    game.hatterika = state


def valid_bid(state, actor, command):
    payload = command.payload
    return (command.command == 'BID' and command.match_id == state.match and state.deck
            and set(payload) == {'round', 'card'} and type(payload['round']) is int
            and payload['round'] == len(state.reveals)+1 and type(payload['card']) is int
            and state.revision-len(state.bids) <= command.expected_revision <= state.revision
            and actor not in state.bids and state.seat(actor) is not None
            and payload['card'] in state.seat(actor).hand)


class BidTarget:
    def __init__(self, game):
        self.game = game

    @property
    def revision(self):
        return self.game.hatterika.revision

    def authorize(self, actor):
        if actor not in self.game.users or actor in self.game.departed:
            raise CommandAccessError(403, 'Spectators cannot bid.')

    def validate_concurrency(self, actor, command):
        if not valid_bid(self.game.hatterika, actor, command):
            raise GameCommandRejected('INVALID_BID', 'That bid is unavailable for this round.')

    def apply(self, actor, command):
        self.game.hatterika.commit(actor, command.payload['card'])
        return []


def snapshot(host, game, viewer):
    state = game.hatterika or roster(game)
    view = state.view(viewer)
    if game.finished:
        # Rotation controls belong to the next roster, not the historical hand.
        view['host'] = next((u for u in game.table.seats(game) if u), None) == viewer
        view['seated'] = viewer in game.table.seats(game)
    players = []
    for index, player in enumerate(view['players'], 1):
        user = player['id']
        name = host.profiles.name(user, index) if host.profiles else f'Player {index}'
        player.update(name=name, avatar=host._avatar(user))
        players.append(dict(player_id=index, user_id=user, display_name=name))
    if game.finished:
        result = room_result(game.room_id, state)
        view['ledger_amount'] = next((a.amount for a in result.amounts if a.player_id == viewer), 0) if result else 0
    engine = None
    if game.started:
        engine = dict(revision=state.revision, phase='FINISHED' if game.finished else 'BIDDING',
                      finished=game.finished, winners=[i for i,p in enumerate(view['players'],1) if p['winner']],
                      turn=dict(player_id=None), current_trick=None, scores_tenths=[])
    return dict(game=engine, room_id=game.room_id, match_id=game.match_id, capacity=game.capacity,
                game_type='hatterika', players=players, revision=state.revision, hatterika=view,
                your_player_id=game.users.index(viewer)+1 if viewer in game.users else None,
                status='ended' if game.ended else 'finished' if game.finished else 'playing' if game.started else 'waiting')
