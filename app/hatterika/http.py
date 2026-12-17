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

    async def access(self, app, room, user, action):
        if not self.pool:
            async with self.lock:
                members = await app.rooms.members(room)
                if user not in members or not await app.rooms.room(room):
                    raise HTTPException(403, 'Room membership required.')
                table = self.memory.get(room, RoomTable(version=''))
                for p in list(table.seats):
                    if not p.bot and p.user not in members:
                        table.remove(p.user)
                await table.apply(room, user, action)
                if table.seats:
                    self.memory[room] = table
                else:
                    self.memory.pop(room, None)
                    table.version = ''
                return table.project(user)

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
                await table.apply(room, user, action, conn)
                if table.seats:
                    await conn.execute('''INSERT INTO hatterika_tables(room_id,state) VALUES(%s,%s)
                        ON CONFLICT(room_id) DO UPDATE SET state=EXCLUDED.state''',
                        (room, Jsonb(table.model_dump())))
                else:
                    await conn.execute('DELETE FROM hatterika_tables WHERE room_id=%s', (room,))
                    table.version = ''
            return table.project(user, hidden)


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
