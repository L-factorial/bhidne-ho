"""Fixed-rule simultaneous bidding. Only view() may cross the transport boundary."""
from collections import Counter
from random import SystemRandom
from uuid import uuid4

from pydantic import BaseModel, Field

CARDS = tuple(range(1, 16))
PRIZES = (*range(1, 11), *range(-5, 0))
_rng = SystemRandom()


class Seat(BaseModel):
    user: str
    bot: bool = False
    released: bool = False
    hand: list[int] = Field(default_factory=list)
    points: int = 0
    total: int = 0
    last: int = 0


class Table(BaseModel):
    seats: list[Seat] = Field(default_factory=list)
    games: int = 0
    match: str = ''
    deck: list[int] = Field(default_factory=list)
    bids: dict[str, int] = Field(default_factory=dict)
    reveals: list[dict] = Field(default_factory=list)
    carry: int = 0
    version: str = Field(default_factory=lambda: uuid4().hex)

    @property
    def owner(self):
        return next((p.user for p in self.seats if not p.bot), None)

    def seat(self, user):
        return next((p for p in self.seats if p.user == user), None)

    def remove(self, user):
        self.seats = [p for p in self.seats if p.user != user]
        if not self.owner:
            self.seats.clear()
            self.games = 0
        self._reset()

    def _reset(self):
        self.match = ''
        self.deck.clear()
        self.bids.clear()
        self.reveals.clear()
        self.carry = 0
        for p in self.seats:
            p.hand.clear()
            p.points = 0
        self.version = uuid4().hex

    def act(self, user, action):
        seat = self.seat(user)
        if action.kind == 'bid':
            if not seat or seat.bot or not self.deck or action.match != self.match or action.round != len(self.reveals)+1:
                raise ValueError('This round is no longer available.')
            if user in self.bids or action.card not in seat.hand:
                raise ValueError('Bid already locked or card unavailable.')
            self.bids[user] = action.card
            if len(self.bids) == len(self.seats):
                self._reveal()
        elif action.version != self.version:
            raise ValueError('Table changed. Please try again.')
        elif action.kind == 'join':
            if seat or self.deck or len(self.seats) >= 5:
                raise ValueError('No seat available.')
            self._reset()
            self.seats.append(Seat(user=user))
        elif action.kind == 'leave' and seat:
            self.remove(user)
        elif user != self.owner:
            raise ValueError('Only the host can do that.')
        elif action.kind == 'end':
            if not self.deck:
                if seat.released:
                    raise ValueError('Table changed. Please try again.')
                # A new waiting table has no completed scores to keep for a rematch.
                if not self.games:
                    self.seats.clear()
            self._reset()
        elif self.deck:
            raise ValueError('Game already started.')
        elif action.kind == 'bot' and len(self.seats) < 5:
            self._reset()
            self.seats.append(Seat(user='bot-'+uuid4().hex, bot=True))
        elif action.kind == 'remove_bot' and any(p.bot for p in self.seats):
            self.remove(next(p.user for p in reversed(self.seats) if p.bot))
        elif action.kind == 'start' and 2 <= len(self.seats) <= 5:
            self._reset()
            self.match = uuid4().hex
            self.deck = _rng.sample(PRIZES, len(PRIZES))
            for p in self.seats:
                p.hand = list(CARDS)
            self._lock_bots()
        else:
            raise ValueError('Action unavailable.')
        self.version = uuid4().hex

    def _lock_bots(self):
        # Commit before any human bid. Bots only use their own remaining hand.
        self.bids = {p.user: _rng.choice(p.hand) for p in self.seats if p.bot}

    def _reveal(self):
        prize = self.deck.pop()
        value = prize + self.carry
        counts = Counter(self.bids.values())
        unique = [v for v, count in counts.items() if count == 1]
        deciding = (max if value > 0 else min)(unique) if unique and value else None
        recipient = None
        for p in self.seats:
            card = self.bids[p.user]
            p.hand.remove(card)
            if card == deciding:
                recipient = p.user
                p.points += value
        self.reveals.append(dict(card=prize, value=value, bids=self.bids, recipient=recipient))
        self.carry = value if not recipient and self.deck else 0
        self.bids = {}
        if self.deck:
            self._lock_bots()
        else:
            self.games += 1
            for p in self.seats:
                p.last = p.points
                p.total += p.points

    def view(self, user):
        own = self.seat(user)
        finished = len(self.reveals) == len(PRIZES)
        high = max(p.points for p in self.seats) if finished else None
        return dict(version=self.version, match=self.match, games=self.games,
                    host=self.owner == user, seated=bool(own),
                    card=self.deck[-1] if self.deck and own else None, carry=self.carry,
                    hand=list(own.hand) if own else [], bid=self.bids.get(user),
                    rounds=list(self.reveals) if own else [], finished=finished,
                    players=[dict(id=p.user, bot=p.bot, locked=p.user in self.bids,
                                  points=p.points, total=p.total, last=p.last,
                                  winner=p.points == high) for p in self.seats])
