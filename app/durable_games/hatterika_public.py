"""Public Hatterika adapter. Each pending seat has an independent clock."""
from secrets import choice
from uuid import UUID

from app.hatterika.game import Seat, Table
from app.hatterika.http import Bid, Change
from .matchmaking import INITIAL, MatchmakingQueue
from .public_ratings import record_result
from .public_turns import AUTO_SECONDS, TURN_SECONDS
from .store import DurableGameConflict


class HatterikaQueue(MatchmakingQueue):
    game = 'hatterika'
    minimum = 2
    maximum = 5
    lock_id = 6
    formation = INITIAL


class PublicHatterika:
    marriage_target = None

    def __init__(self, table):
        self.table = table
        self.match_id = table.match
        self.users = [p.user for p in table.seats]
        self.finished = not table.deck

    @classmethod
    def start(cls, users):
        table = Table(seats=[Seat(user=user) for user in users])
        table.act(table.owner, Change(kind='start', version=table.version))
        return cls(table)

    @classmethod
    def restore(cls, checkpoint):
        return cls(Table.model_validate(checkpoint['hatterika']))

    def checkpoint(self):
        return dict(data=dict(match_id=self.match_id, game_type='hatterika'),
                    hatterika=self.table.model_dump())

    def view(self, user, names, bots, avatars):
        ids = {u: str(i) for i, u in enumerate(self.users, 1)}
        view = self.table.view(user)
        view.update(me=ids[user], host=False)
        # Replacement bots play out the cards but their seats forfeited.
        # Score only the remaining humans, just as settlement does.
        if view['finished']:
            high = max((p['points'] for i, p in enumerate(view['players'], 1) if i not in bots), default=None)
            for i, seat in enumerate(view['players'], 1):
                seat['winner'] = i not in bots and seat['points'] == high
        for i, seat in enumerate(view['players'], 1):
            seat.update(id=str(i), bot=i in bots, avatar=None if i in bots else avatars.get(seat['id']),
                        name=str(i) if i in bots else names.get(seat['id'], f'Player {i}'))
        view['rounds'] = [dict(r, recipient=ids.get(r['recipient']),
                               bids={ids[u]: card for u, card in r['bids'].items()})
                          for r in view['rounds']]
        return view

    def apply(self, actor, command):
        # Other seats locking bids does not invalidate this round's revision.
        if (command.command != 'BID' or command.expected_revision != len(self.table.reveals)
                or set(command.payload) != {'card'}):
            raise DurableGameConflict('Invalid public bid')
        try:
            self.bid(actor, command.payload['card'])
        except ValueError as exc:
            raise DurableGameConflict('Invalid public bid') from exc

    def bid(self, actor, card):
        self.table.act(actor, Bid(kind='bid', match=self.match_id,
                                  round=len(self.table.reveals)+1, card=card))
        self.finished = not self.table.deck

    def automatic(self, seat):
        player = self.table.seats[int(seat)-1]
        self.bid(player.user, choice(player.hand))

    def schedule(self, previous, humans, now):
        turns = {}
        token = len(self.table.reveals)
        # Allow time for polling and the longest (7.2s) clash playback.
        grace = 9 if token else 0
        for i, user in enumerate(self.users, 1):
            if user in self.table.bids:
                continue
            bot = user not in humans
            prior = previous.get(str(i))
            if prior and prior['token'] == token and prior['bot'] == bot:
                turns[str(i)] = prior
            else:
                turns[str(i)] = dict(token=token, bot=bot,
                                     deadline=now + grace + (AUTO_SECONDS if bot else TURN_SECONDS))
        return turns

    async def settle(self, db, humans):
        scores = {UUID(p.user[5:]): p.points for p in self.table.seats}
        forfeits = {UUID(u[5:]) for u in self.users if u not in humans}
        high = max((s for p, s in scores.items() if p not in forfeits), default=None)
        winners = {p for p, s in scores.items() if s == high and p not in forfeits}
        await record_result(db, UUID(self.match_id), 'hatterika', list(scores), scores, winners, forfeits)
