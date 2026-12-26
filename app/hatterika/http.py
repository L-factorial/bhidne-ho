"""One independent, fixed-rule table per room. Only all-human matches settle in the room ledger."""
import asyncio
import logging
from asyncio import Lock
from contextlib import asynccontextmanager, suppress
from time import time
from hashlib import sha256
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from app.models.user import UserIdentity
from app.players.service import PlayerNotFound
from app.players.store import internal_id
from app.transport.http import current_user
from app.ledger import InMemoryLedgerStore, PostgresLedgerStore
from .ledger import room_result
from .social import RoomTable, Social

PATH = '/hatterika/{room_id}'
router = APIRouter()


class Change(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    kind: Literal['join', 'invite', 'leave', 'start', 'bot', 'remove_bot', 'end']
    version: str = Field(max_length=32)
    invitees: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=20)


class Bid(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    kind: Literal['bid']
    match: str = Field(min_length=32, max_length=32)
    round: int = Field(ge=1, le=15)
    card: int = Field(ge=1, le=15)


class Tables:
    def __init__(self, pool=None, *, ledger_store=None):
        self.pool = pool
        self.ledger = ledger_store or (PostgresLedgerStore(pool) if pool else InMemoryLedgerStore())
        self.memory = {}
        self.lock = Lock()
        self.host = None

    async def _record_completion(self, room, table, previous_games, conn=None):
        if table.games <= previous_games:
            return
        result = room_result(room, table)
        if result is not None:
            if conn is None:
                await self.ledger.record_game(result)
            else:
                await self.ledger.record_game_in_transaction(conn, result)
        table.ledger_amounts = {item.player_id: item.amount for item in result.amounts} if result else None

    async def _memory_tick(self, room, table, now):
        if table.deadline is not None and now < table.deadline:
            return table
        # Publish the final reveal only after its ledger write succeeds.
        updated = table.model_copy(deep=True)
        updated.tick(now)
        await self._record_completion(room, updated, table.games)
        if updated.seats:
            self.memory[room] = updated
        else:
            self.memory.pop(room, None)
            updated.version = ''
        return updated

    @asynccontextmanager
    async def timers(self):
        async def run():
            while True:
                try:
                    await self.tick()
                except Exception:
                    logging.getLogger(__name__).exception('Hatterika timer sweep failed')
                await asyncio.sleep(1)

        task = asyncio.create_task(run(), name='hatterika-timers')
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    async def tick(self):
        if not self.pool:
            async with self.lock:
                now = time()
                for room, table in list(self.memory.items()):
                    await self._memory_tick(room, table, now)
            return
        # Multiple workers can sweep simultaneously. Commands lock the same
        # row, so a timeout cannot overwrite a bid or resolve a round twice.
        async with self.pool.connection() as conn, conn.transaction():
            rows = await (await conn.execute("""
                SELECT room_id, state, extract(epoch FROM statement_timestamp())::float8
                FROM hatterika_tables
                WHERE NOT (state ? 'deadline')
                   OR (state->>'deadline')::float8 <= extract(epoch FROM statement_timestamp())
                ORDER BY (state->>'deadline')::float8 NULLS FIRST
                LIMIT 64 FOR UPDATE SKIP LOCKED
            """)).fetchall()
            for room, state, now in rows:
                table = RoomTable.model_validate(state)
                previous_games = table.games
                table.tick(now)
                await self._record_completion(room, table, previous_games, conn)
                if not table.seats:
                    await conn.execute('DELETE FROM hatterika_tables WHERE room_id=%s', (room,))
                    continue
                await conn.execute('UPDATE hatterika_tables SET state=%s WHERE room_id=%s',
                                   (Jsonb(table.model_dump()), room))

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

    async def _view(self, room, user, table, hidden=(), conn=None, *, now=None):
        view = table.project(user, hidden)
        if view['seated'] and table.deadline is not None:
            view['remaining_ms'] = max(0, int((table.deadline - (time() if now is None else now)) * 1000))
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
        if isinstance(action, Change) and action.invitees:
            if action.kind not in ('join', 'invite') or user in action.invitees:
                raise HTTPException(400, 'Invalid invitation.')
            try:
                profiles = await app.players.store.get_players(action.invitees)
            except PlayerNotFound:
                profiles = []
            if set(action.invitees) != {p['user_id'] for p in profiles}:
                raise HTTPException(404, 'Invitation recipient not found.')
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
                if table.seats:
                    table = await self._memory_tick(room, table, time())
                previous_games = table.games
                if (isinstance(action, Bid) and len(table.deck) == 1) or isinstance(action, Change):
                    table = table.model_copy(deep=True)
                await self._check_seats(room, user, table, action)
                await table.apply(room, user, action)
                await self._record_completion(room, table, previous_games)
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
                'SELECT state, extract(epoch FROM clock_timestamp())::float8 FROM hatterika_tables '
                'WHERE room_id=%s' + (' FOR UPDATE' if action else ''), (room,))).fetchone()
            now = row[1] if row else None
            table = RoomTable.model_validate(row[0]) if row else RoomTable(version='')
            # Older workers retained even unplayed, fully expired rosters.
            # Preserve the revision until the next successful join.
            if (table.seats and not table.games and not table.match and not table.ended_match
                    and all(p.released for p in table.seats)):
                table = RoomTable(version=table.version)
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
                # Sample after any wait on room or player locks, including first join.
                now, = await (await conn.execute(
                    'SELECT extract(epoch FROM clock_timestamp())::float8')).fetchone()
                if table.deadline is None:
                    table.schedule(now)
                previous_games = table.games
                await table.apply(room, user, action, conn, now=now)
                await self._record_completion(room, table, previous_games, conn)
                if table.seats:
                    await conn.execute('''INSERT INTO hatterika_tables(room_id,state) VALUES(%s,%s)
                        ON CONFLICT(room_id) DO UPDATE SET state=EXCLUDED.state''',
                        (room, Jsonb(table.model_dump())))
                else:
                    await conn.execute('DELETE FROM hatterika_tables WHERE room_id=%s', (room,))
                    table.version = ''
            return await self._view(room, user, table, hidden, conn, now=now)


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


@router.get('/hatterika')
async def my_tables(request: Request, response: Response, user: UserIdentity = Depends(current_user)):
    response.headers['Cache-Control'] = 'private, no-store'
    app = request.app.state
    tables = app.hatterika
    viewer = user.user_id
    result = []
    if tables.pool:
        async with tables.pool.connection() as conn:
            rows = await (await conn.execute('''
                SELECT r.id, r.name, h.state, m.user_id IS NOT NULL
                FROM hatterika_tables h JOIN rooms r ON r.id=h.room_id
                LEFT JOIN room_memberships m ON m.room_id=r.id AND m.user_id=%s
                WHERE (m.user_id IS NOT NULL AND h.state->'seats' @> %s)
                   OR (h.state->'invites' ? %s
                       AND (r.visibility='public' OR m.user_id IS NOT NULL)
                       AND NOT EXISTS (SELECT FROM jsonb_array_elements(h.state->'seats') p
                           WHERE CASE WHEN (p->>'bot')::boolean THEN false
                               ELSE NOT social_contact_allowed(%s,substring(p->>'user' from 6)::uuid,
                                   to_timestamp((h.state->'invites'->%s::text->>'issued')::float8)) END))
            ''', (internal_id(viewer), Jsonb([{'user': viewer}]), viewer, internal_id(viewer), viewer))).fetchall()
            candidates = [(room, name, RoomTable.model_validate(state), member)
                          for room, name, state, member in rows]
    else:
        candidates = []
        async with tables.lock:
            for room, table in tables.memory.items():
                if not table.seat(viewer) and viewer not in table.invites:
                    continue
                info = await app.rooms.room(room)
                if info:
                    candidates.append((room, info['name'], table, viewer in await app.rooms.members(room)))
    for room, name, table, member in candidates:
        seat = table.seat(viewer)
        seated = bool(member and seat and not seat.released)
        if seated or (viewer in table.invites and len(table.seats) < 5 and not table.deck):
            listing = dict(room_id=room, name=name, seated=seated)
            if seated and not table.match:
                listing['leave_version'] = table.version
            result.append(listing)
    return sorted(result, key=lambda item: not item['seated'])


@router.get(PATH)
async def state(room_id: str, request: Request, response: Response,
                user: UserIdentity = Depends(current_user)):
    return await project(request, response, room_id, user)


@router.post(PATH)
async def act(room_id: str, body: Annotated[Bid | Change, Field(discriminator='kind')],
              request: Request, response: Response, user: UserIdentity = Depends(current_user)):
    return await project(request, response, room_id, user, body)
