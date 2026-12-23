"""One independent, fixed-rule table per room. No settlement or ledger writes."""
from asyncio import Lock
from hashlib import sha256
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from app.models.user import UserIdentity
from app.players.store import internal_id
from app.transport.http import current_user
from .social import RoomTable, Social

PATH = '/hatterika/{room_id}'
router = APIRouter()


class Change(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    kind: Literal['join', 'leave', 'start', 'bot', 'remove_bot', 'end']
    version: str = Field(max_length=32)


class Bid(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    kind: Literal['bid']
    match: str = Field(min_length=32, max_length=32)
    round: int = Field(ge=1, le=15)
    card: int = Field(ge=1, le=15)


class Tables:
    def __init__(self, pool=None):
        self.pool = pool
        self.memory = {}
        self.lock = Lock()
        self.host = None

    async def occupied(self, user, *, excluding=None, table_id=None, conn=None):
        if conn is not None:
            conflict, = await (await conn.execute('SELECT game_seat_conflict(%s,%s,%s)',
                                                   (internal_id(user), table_id, excluding))).fetchone()
            return conflict
        if self.pool:
            async with self.pool.connection() as connection:
                return await self.occupied(user, excluding=excluding, table_id=table_id, conn=connection)
        for room, table in list(self.memory.items()):
            seat = table.seat(user)
            if room != excluding and seat and not seat.released:
                if not self.host or user in await self.host.rooms.members(room):
                    return True
        return False

    async def _elsewhere(self, user, room, conn):
        if self.host and self.host._occupied_game(user):
            return True
        return await self.occupied(user, excluding=room, conn=conn)

    async def _view(self, room, user, table, hidden=(), conn=None):
        view = table.project(user, hidden)
        seat = table.seat(user)
        if (not seat or seat.released) and await self._elsewhere(user, room, conn):
            view['seated_elsewhere'] = True
        return view

    async def _check_seats(self, room, user, table, action, conn=None):
        if not isinstance(action, Change) or action.kind not in ('join', 'start'):
            return
        if action.kind == 'start' and table.owner != user:
            raise ValueError('Only the host can do that.')
        candidates = [user] if action.kind == 'join' else [p.user for p in table.seats if not p.bot]
        if conn:
            # Same identity locks as hosted table commands and public match creation.
            await conn.execute('SELECT id FROM users WHERE id=ANY(%s::uuid[]) ORDER BY id FOR UPDATE',
                               ([internal_id(u) for u in candidates],))
        for candidate in candidates:
            if await self._elsewhere(candidate, room, conn):
                code = 'PLAYER_ALREADY_AT_TABLE' if candidate == user else 'OTHER_PLAYER_SEATED'
                raise HTTPException(409, {'code': code, 'detail': 'A player is already seated at another table.'})

    async def access(self, app, room, user, action):
        if self.host and isinstance(action, Change) and action.kind in ('join', 'start'):
            async with self.host._catalog_lock:
                return await self._access(app, room, user, action)
        return await self._access(app, room, user, action)

    async def _access(self, app, room, user, action):
        if not self.pool:
            async with self.lock:
                members = await app.rooms.members(room)
                if user not in members or not await app.rooms.room(room):
                    raise HTTPException(403, 'Room membership required.')
                table = self.memory.get(room, RoomTable(version=''))
                for p in list(table.seats):
                    if not p.bot and p.user not in members:
                        table.remove(p.user)
                await self._check_seats(room, user, table, action)
                await table.apply(room, user, action)
                if table.seats:
                    self.memory[room] = table
                else:
                    self.memory.pop(room, None)
                    table.version = ''
                return await self._view(room, user, table)

        async with self.pool.connection() as conn, conn.transaction():
            uid = internal_id(user)
            member = await (await conn.execute(
                'SELECT 1 FROM room_memberships WHERE room_id=%s AND user_id=%s FOR SHARE',
                (room, uid))).fetchone()
            if not member:
                raise HTTPException(403, 'Room membership required.')
            if action:
                # Serialize first join as well as later bids across workers.
                await conn.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                                   ('hatterika:'+room,))
            row = await (await conn.execute(
                'SELECT state FROM hatterika_tables WHERE room_id=%s', (room,))).fetchone()
            table = RoomTable.model_validate(row[0]) if row else RoomTable(version='')
            humans = [internal_id(p.user) for p in table.seats if not p.bot]
            hidden = set()
            if humans:
                members = await (await conn.execute(
                    '''SELECT user_id, social_blocked(%s,user_id) FROM room_memberships
                       WHERE room_id=%s AND user_id=ANY(%s::uuid[]) FOR SHARE''', (uid, room, humans))).fetchall()
                if not table.seat(user) and any(blocked for _, blocked in members):
                    raise HTTPException(403, 'Table unavailable.')
                hidden = {f'user-{key}' for key, blocked in members if blocked}
                active = {f'user-{key}' for key, _ in members}
                for p in list(table.seats):
                    if not p.bot and p.user not in active:
                        table.remove(p.user)
            if action:
                await self._check_seats(room, user, table, action, conn)
                await table.apply(room, user, action, conn)
                if table.seats:
                    await conn.execute('''INSERT INTO hatterika_tables(room_id,state) VALUES(%s,%s)
                        ON CONFLICT(room_id) DO UPDATE SET state=EXCLUDED.state''',
                        (room, Jsonb(table.model_dump())))
                else:
                    await conn.execute('DELETE FROM hatterika_tables WHERE room_id=%s', (room,))
                    table.version = ''
            return await self._view(room, user, table, hidden, conn)


async def project(request, response, room, user, change=None):
    response.headers['Cache-Control'] = 'private, no-store'
    app = request.app.state
    try:
        view = await app.hatterika.access(app, room, user.user_id, change)
    except ValueError as error:
        raise HTTPException(409, str(error)) from None
    humans = [p['id'] for p in view['players'] if not p['bot']]
    profiles = {p['user_id']: p for p in await app.players.store.get_players(humans)} if humans else {}
    for i, player in enumerate(view['players']):
        profile = profiles.get(player['id'], {})
        player['name'] = profile.get('display_name') or profile.get('username') or str(i+1)
        player['avatar'] = profile.get('avatar_url') or (f'preset:male_0{i+1}' if player['bot'] else None)
    # Avoid resending the full conversation on every 1.2-second poll. Compute
    # this after filtering so expiry and blocks invalidate the viewer's cache.
    if 'social' in view and change is None:
        ids = ''.join(event['id'] for event in view['social'])
        tag = sha256((view['match'] + ids).encode()).hexdigest()
        view['social_tag'] = tag
        if request.query_params.get('social_tag') == tag:
            del view['social']
    for event in view.get('social', []):
        sender = view['players'][event['sender_player_id'] - 1]
        event.update(sender_name=sender['name'], sender_avatar_url=sender['avatar'])
    return view


@router.post(PATH + '/social')
async def social(room_id: str, body: Social, request: Request, response: Response,
                 user: UserIdentity = Depends(current_user)):
    view = await project(request, response, room_id, user, body)
    return view['social'][-1]


@router.get(PATH)
async def state(room_id: str, request: Request, response: Response,
                user: UserIdentity = Depends(current_user)):
    return await project(request, response, room_id, user)


@router.post(PATH)
async def act(room_id: str, body: Annotated[Bid | Change, Field(discriminator='kind')],
              request: Request, response: Response, user: UserIdentity = Depends(current_user)):
    return await project(request, response, room_id, user, body)
