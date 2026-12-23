"""Match-scoped social events for the private room table only."""
from time import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.models.chat import ChatInput
from app.models.table_social import TablePokePayload
from .game import Table


class Chat(ChatInput):
    kind: Literal['chat']


class Reaction(TablePokePayload):
    kind: Literal['poke']


class Social(BaseModel):
    model_config = ConfigDict(extra='forbid')
    match: str = Field(min_length=32, max_length=32)
    event: Annotated[Chat | Reaction, Field(discriminator='kind')]


class RoomTable(Table):
    events: list[dict] = Field(default_factory=list)

    def _reset(self):
        super()._reset()
        self.events.clear()

    async def apply(self, room, user, action, conn=None):
        if not isinstance(action, Social):
            if action:
                self.act(user, action)
                # End keeps the roster and scores for a possible rematch, but
                # no longer holds seats. Starting again must reacquire them.
                if action.kind in ('end', 'start'):
                    for seat in self.seats:
                        seat.released = action.kind == 'end'
            return
        humans = {i: p.user for i, p in enumerate(self.seats, 1) if not p.bot}
        if user not in humans.values() or self.match != action.match:
            raise HTTPException(403, 'Join this game to use chat and pokes.')
        item = action.event
        poke = isinstance(item, Reaction)
        target = humans.get(item.recipient_player_id) if poke else None
        if poke and (not target or target == user or not item.reaction):
            raise HTTPException(409, 'Choose a reaction and another seated player.')
        now = int(time() * 1000)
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
        if self.match and view['seated']:
            now = int(time() * 1000)
            view['social'] = [dict(e) for e in self.events if e['expires_at'] > now
                              and e['sender_id'] not in blocked and e.get('recipient_id') not in blocked]
        return view
