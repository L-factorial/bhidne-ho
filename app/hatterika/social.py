"""Match-scoped social events for the private room table only."""
from secrets import choice
from time import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.models.chat import ChatInput
from app.models.table_social import TablePokePayload
from .game import Table

IDLE_SECONDS = 30 * 60
BID_SECONDS = 60


class Chat(ChatInput):
    kind: Literal['chat']


class Reaction(TablePokePayload):
    kind: Literal['poke']


class Social(BaseModel):
    model_config = ConfigDict(extra='forbid')
    match: str = Field(min_length=32, max_length=32)
    event: Annotated[Chat | Reaction, Field(discriminator='kind')]


class Invitation(BaseModel):
    sender: str
    issued: float


class RoomTable(Table):
    invites: dict[str, Invitation] = Field(default_factory=dict)
    events: list[dict] = Field(default_factory=list)

    ended_match: bool = False
    deadline: float | None = None
    ledger_amounts: dict[str, int] | None = None

    def schedule(self, now):
        if self.deck:
            self.deadline = now + BID_SECONDS
        elif any(not p.bot and not p.released for p in self.seats):
            self.deadline = now + IDLE_SECONDS
        else:
            self.deadline = None

    def tick(self, now):
        if self.deadline is None:
            # Existing snapshots and membership-trigger resets have no clock.
            self.schedule(now)
            return
        if now < self.deadline:
            return
        if self.deck:
            for seat in self.seats:
                if seat.user not in self.bids:
                    self.bids[seat.user] = choice(seat.hand)
            self._reveal()
            self.version = uuid4().hex
        else:
            self.invites.clear()
            # Only completed games have scores worth keeping for a rematch.
            if not self.games:
                self.seats.clear()
            self._reset()
            for seat in self.seats:
                seat.released = True
        self.schedule(now)

    def _reset(self):
        super()._reset()
        self.ended_match = False
        self.ledger_amounts = None
        self.events.clear()
        self.deadline = None

    def remove(self, user):
        super().remove(user)
        self.invites = {k: v for k, v in self.invites.items() if v.sender != user}

    async def _invite(self, room, user, invitees, conn, now):
        if self.deck or len(self.seats) >= 5:
            raise ValueError('No seat available.')
        targets = sorted(set(invitees) - {p.user for p in self.seats})
        if len(set(self.invites) | set(targets)) > 20:
            raise ValueError('Too many invitations.')
        if conn is not None:
            from app.durable_games.invitations import eligibility, reserve_rate
            for item in await eligibility(conn, room, user, targets):
                if not item['eligible']:
                    raise HTTPException(403, item['reason'])
            reason = await reserve_rate(conn, user, len(targets))
            if reason:
                raise HTTPException(403, reason)
        for target in targets:
            self.invites[target] = Invitation(sender=user, issued=now)

    async def apply(self, room, user, action, conn=None, *, now=None):
        now = time() if now is None else now
        if action and self.deadline is not None and now >= self.deadline:
            raise ValueError('Table changed. Please try again.')
        if not isinstance(action, Social):
            if action:
                if action.kind == 'join' and self.seat(user) and self.seat(user).released:
                    if self.version != action.version:
                        raise ValueError('Table changed. Please try again.')
                    self.seat(user).released = False
                    self.version = uuid4().hex
                elif action.kind == 'invite':
                    if not self.seat(user) or self.seat(user).released or action.version != self.version:
                        raise ValueError('Join this table to invite players.')
                else:
                    self.act(user, action)
                if action.kind == 'join':
                    self.invites.pop(user, None)
                if action.kind in ('join', 'invite') and action.invitees:
                    await self._invite(room, user, action.invitees, conn, now)
                if action.kind == 'invite':
                    return
                # End keeps the roster and scores for a possible rematch, but
                # no longer holds seats. Starting again must reacquire them.
                if action.kind in ('end', 'start'):
                    self.ended_match = action.kind == 'end'
                    self.invites.clear()
                    for seat in self.seats:
                        seat.released = action.kind == 'end'
                # A partial bid must never extend the other players' time.
                if action.kind != 'bid' or not self.deadline or user not in self.bids:
                    self.schedule(now)
            return
        humans = {i: p.user for i, p in enumerate(self.seats, 1) if not p.bot}
        if user not in humans.values() or self.match != action.match:
            raise HTTPException(403, 'Join this game to use chat and pokes.')
        item = action.event
        poke = isinstance(item, Reaction)
        target = humans.get(item.recipient_player_id) if poke else None
        if poke and (not target or target == user or not item.reaction):
            raise HTTPException(409, 'Choose a reaction and another seated player.')
        now = int(now * 1000)
        kind = 'TABLE_REACTION' if poke else 'TABLE_CHAT_MESSAGE'
        if any(e['sender_id'] == user and e['type'] == kind and
               now - e['sent_at'] < (1500 if poke else 1000) for e in self.events):
            raise HTTPException(429, 'Wait a moment before sending another message.')
        text = item.text if not poke or item.reaction == 'punchline' else None
        if conn is not None:
            from app.durable_games.queries import QueryAccessDenied
            from app.moderation.policy import require_posting
            from app.player_blocks.service import require_contact
            try:
                await require_posting(conn, user, text=text, consume=True)
                if target:
                    await require_contact(conn, user, target)
            except QueryAccessDenied as exc:
                raise HTTPException(403, str(exc)) from None
        event = dict(type=kind, id=uuid4().hex, room_id=room, match_id=self.match, sender_id=user,
                     sender_player_id=next(i for i, uid in humans.items() if uid == user),
                     sent_at=now, ephemeral=True, expires_at=now + (5000 if poke else 3600000))
        if text:
            event['text'] = text
        if poke:
            event.update(recipient_id=target, recipient_player_id=item.recipient_player_id,
                         reaction=item.reaction)
        # Stored under the same lock as bids, without advancing game version or round.
        self.events = [e for e in self.events if e['expires_at'] > now][-49:] + [event]

    def project(self, user, blocked=()):
        view = self.view(user)
        if self.seat(user) and self.seat(user).released:
            view['released'] = True
        if view['finished'] and view['seated'] and self.ledger_amounts is not None:
            view['ledger_amount'] = self.ledger_amounts.get(user, 0)
        if self.match and view['seated']:
            now = int(time() * 1000)
            view['social'] = [dict(e) for e in self.events if e['expires_at'] > now
                              and e['sender_id'] not in blocked and e.get('recipient_id') not in blocked]
        return view
