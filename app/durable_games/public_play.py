"""Isolated public game lifecycle. A locked match row owns each engine transition."""
import asyncio
import logging
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from psycopg.types.json import Jsonb

from app.adapters.callbreak.host import CallBreakCommandTarget
from app.games.base import GameCommandRejected
from app.multiplayer.avatars import avatar_url
from app.runtime.command_runtime import CommandAccessError, request_fingerprint, validate_concurrency
from app.test_games.service import HostedGame
from .callbreak_matchmaking import CallBreakQueue
from .checkpoints import capture_checkpoint
from .executor import _DetachedHost
from .hatterika_public import PublicHatterika, HatterikaQueue
from .initial_start import build_initial_engine
from .matchmaking import START_GRACE
from .marriage_matchmaking import MarriageQueue
from .public_ratings import callbreak_winners, settle
from .public_turns import MAX_MISSES, RECONNECT_SECONDS, automatic_move, next_deadline, schedule
from .seat_offers import now as db_now
from .store import DurableGameConflict
from .view_generation import _projection

log = logging.getLogger(__name__)


def _extend_reconnect(turn, seen, now):
    if turn.get('extended') or now - seen <= 6 or seen + RECONNECT_SECONDS <= now:
        return False
    turn.update(extended=True, deadline=seen + RECONNECT_SECONDS)
    return True


async def _resume_overdue_turn(db, match, player, seat, observed):
    # Serialize with the worker before the heartbeat replaces disconnect evidence.
    # Re-read all clocks so a simultaneous bid cannot be overwritten.
    row = await (await db.execute("""SELECT turns FROM public_matches
        WHERE id=%s AND status='playing' FOR UPDATE""", (match,))).fetchone()
    if not row:
        return
    turns = row[0]
    current = turns.get(seat)
    if current != observed:
        if current and current['token'] == observed['token'] and current.get('extended'):
            observed.update(current)
        return
    person = await (await db.execute("""SELECT extract(epoch FROM last_seen)::float8
        FROM public_participants WHERE match_id=%s AND player_id=%s FOR UPDATE""",
        (match, player))).fetchone()
    if person and _extend_reconnect(current, person[0], await db_now(db)):
        await db.execute("""UPDATE public_matches SET turns=%s,due_at=to_timestamp(%s)
            WHERE id=%s""", (Jsonb(turns), next_deadline(turns), match))
        observed.update(current)


class PublicPlay:
    def __init__(self, pool):
        self.pool = pool
        self.queues = {q.game: q(pool) for q in (MarriageQueue, CallBreakQueue, HatterikaQueue)}
        self.task = None
        self.ready_cursor = {}
        self.timeout_cursor = None

    async def start(self):
        self.task = asyncio.create_task(self._run(), name='public-matchmaking')

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def _run(self):
        while True:
            await asyncio.sleep(1)
            try:
                await self.tick()
            except Exception:
                log.exception('Public matchmaking sweep failed')

    async def tick(self):
        async with self.pool.connection() as db, db.transaction():
            # Advance past failed or locked rows too. The UUID breaks ties when
            # a whole page shares one deadline. Wrap once the backlog is drained.
            query = """SELECT id,due_at FROM public_matches
                WHERE status='playing' AND due_at<=now() """
            order = ' ORDER BY due_at,id LIMIT 64'
            due = []
            if self.timeout_cursor:
                due = await (await db.execute(query + 'AND (due_at,id)>(%s,%s)' + order,
                                              self.timeout_cursor)).fetchall()
            if not due:
                due = await (await db.execute(query + order)).fetchall()
            self.timeout_cursor = (due[-1][1], due[-1][0]) if len(due) == 64 else None
            await db.execute("""DELETE FROM public_matches
                WHERE status<>'playing' AND updated_at < now()-interval '1 day'""")
            games = await (await db.execute("SELECT DISTINCT game FROM matchmaking_searches")).fetchall()
        for identity, _ in due:
            try:
                await self._timeout(identity)
            except Exception:
                log.exception('Public turn failed for match %s', identity)
        for (kind,) in games:
            queue = self.queues[kind]
            try:
                await queue.tick()
                async with self.pool.connection() as db:
                    # Rotate the bounded scan even if a full page fails to start.
                    ready = await (await db.execute("""SELECT id FROM matchmaking_batches
                        WHERE game=%s AND ready_at IS NOT NULL ORDER BY id <= %s, id LIMIT 32""",
                        (kind, self.ready_cursor.get(kind, 0)))).fetchall()
            except Exception:
                log.exception('Public queue sweep failed for %s', kind)
                continue
            for (batch,) in ready:
                self.ready_cursor[kind] = batch
                async def create(db, identity, players):
                    await self._create(db, kind, identity, players)
                try:
                    await queue.start_ready(batch, create)
                except Exception:
                    # start_ready rolls back only this roster. Retry on a later sweep.
                    log.exception('Public match creation failed for %s batch %s', kind, batch)

    @staticmethod
    async def _create(db, kind, batch, players):
        # HostedGame needs an internal scope for its codecs. Nothing is registered
        # in the room catalog, social lanes, shared tables, or settlement ledger.
        users = [f'user-{p}' for p in players]
        # Resolve collisions in FIFO order. Names never authorize an action or identify a score.
        requested = dict(await (await db.execute("""SELECT player_id,nickname FROM matchmaking_searches
            WHERE batch_id=%s""", (batch,))).fetchall())
        names, counts = {}, {}
        for seat, player in enumerate(players, 1):
            name = requested.get(player) or f'Player {seat}'
            key = name.casefold()
            counts[key] = counts.get(key, 0) + 1
            names[f'user-{player}'] = name if counts[key] == 1 else f'{name} #{counts[key]}'
        if kind == 'hatterika':
            game = PublicHatterika.start(users)
            checkpoint = game.checkpoint()
            turns = game.schedule({}, set(users), await db_now(db))
        else:
            game = HostedGame(f'public-{batch}', len(players), users, game_type=kind)
            host = _DetachedHost(0)
            host.game = game
            build_initial_engine(host, game, f'public-start-{batch}')
            checkpoint = capture_checkpoint(game, table_revision=1)
            turns = schedule(game, {}, set(game.users), await db_now(db))
        await db.execute("""INSERT INTO public_matches(id,batch_id,checkpoint,turns,due_at,nicknames)
            VALUES (%s,%s,%s,%s,to_timestamp(%s),%s)""",
            (UUID(game.match_id), batch, Jsonb(checkpoint), Jsonb(turns), next_deadline(turns), Jsonb(names)))
        for player in players:
            await db.execute('INSERT INTO public_participants(player_id,match_id) VALUES (%s,%s)',
                             (player, UUID(game.match_id)))

        await db.execute("""
            INSERT INTO push_deliveries(id,device_id,kind,room_id,event_key,action_key,expires_at)
            SELECT gen_random_uuid(),id,'public_match_started','',%s,%s,now()+interval '90 seconds'
            FROM push_devices WHERE user_id=ANY(%s::uuid[])
        """, (f'start:{game.match_id}', game.match_id, list(players)))

    async def state(self, player, *, check_command=None):
        async with self.pool.connection() as db, db.transaction():
            # Read membership and search together. Match creation atomically
            # replaces the search, so either side must be visible in this snapshot.
            row = await (await db.execute("""
                SELECT m.id,m.status,m.checkpoint,m.turns,p.misses,m.bot_seats,m.nicknames,
                    s.game,s.request_id,s.offer_id,s.accepted,b.ready_at,
                    extract(epoch FROM (now()-b.ready_at))::float8,
                    extract(epoch FROM (coalesce(s.deadline,s.expires_at)-now()))::float8 AS remaining_seconds,
                    (SELECT count(*) FROM matchmaking_searches t WHERE t.batch_id=s.batch_id),
                    (SELECT count(*) FROM matchmaking_searches t WHERE t.batch_id=s.batch_id AND t.accepted),
                    (SELECT count(*) FROM matchmaking_searches t WHERE t.game=s.game AND t.batch_id IS NULL
                        AND t.position<s.position AND t.eligible_at<=now() AND t.expires_at>now()),
                    extract(epoch FROM (s.eligible_at-now()))::float8 AS cooldown_seconds, s.nickname,
                    EXISTS(SELECT 1 FROM public_actions a WHERE a.match_id=m.id AND a.player_id=p.player_id
                           AND a.command_id=%s),
                    CASE WHEN p.player_id IS NULL AND s.player_id IS NULL THEN game_seat_conflict(u.id) END
                FROM (VALUES (%s::uuid)) AS u(id)
                LEFT JOIN public_participants p ON p.player_id=u.id
                LEFT JOIN matchmaking_searches s ON s.player_id=u.id
                LEFT JOIN public_matches m ON m.id=p.match_id
                LEFT JOIN matchmaking_batches b ON b.id=s.batch_id
            """, (check_command, player))).fetchone()
            if row and row[0] is not None:
                identity, status, checkpoint, turns, misses, bots, names = row[:7]
                receipt = dict(action_confirmed=row[-2]) if check_command else {}
                if status == 'abandoned':
                    return dict(status=status, match_id=identity.hex)
                # Resolve only preset avatars, keeping profile names out of public play.
                profiles = await (await db.execute('''SELECT user_id, avatar_id FROM user_profiles
                    WHERE user_id=ANY(%s::uuid[]) AND avatar_id IS NOT NULL''',
                    ([UUID(user[5:]) for user in names],))).fetchall()
                avatars = {f'user-{uid}': avatar_url(preset) for uid, preset in profiles}
                if 'hatterika' in checkpoint:
                    view = PublicHatterika.restore(checkpoint).view(f'user-{player}', names, bots, avatars)
                    seat = view['me']
                else:
                    host, game = _projection(checkpoint, names, 0)
                    view = jsonable_encoder(host._game_snapshot(game, f'user-{player}'))
                    view.pop('room_id', None)
                    if status == 'finished' and game.game_type == 'callbreak':
                        view['game']['winners'] = callbreak_winners(game.state, bots)
                    # Keep stable game-local identifiers without exposing account IDs.
                    for participant in view['players']:
                        number = participant['player_id']
                        participant['avatar_url'] = None if number in bots else avatars.get(participant['user_id'])
                        if number in bots:
                            participant['display_name'] = f'Bot {number}'
                        else:
                            participant['display_name'] = names.get(participant['user_id'], f'Player {number}')
                        participant['user_id'] = f'public-{identity.hex}-{number}'
                    seat = str(view['your_player_id'])
                turn = turns.get(seat)
                if turn:
                    now = await db_now(db)
                    if now >= turn['deadline'] and not turn.get('extended'):
                        await _resume_overdue_turn(db, identity, player, seat, turn)
                        now = await db_now(db)
                    view['remaining_ms'] = max(0, int((turn['deadline'] - now)*1000))
                if status == 'playing':
                    await db.execute("""UPDATE public_participants SET last_seen=clock_timestamp()
                        WHERE player_id=%s AND match_id=%s AND last_seen<now()-interval '3 seconds'""",
                        (player, identity))
                view.update(is_creator=False, chat_enabled=False, public_misses=misses)
                if status == 'finished':
                    result = await (await db.execute('''SELECT delta_milli, rating_after FROM public_rating_results
                        WHERE match_id=%s AND player_id=%s''', (identity, player))).fetchone()
                    if result:
                        view.update(rating_change=round(result[0]/1000), rating=round(result[1]/1000))
                if 'hatterika' in checkpoint:
                    return dict(status=status, game='hatterika', match_id=identity.hex, hatterika=view, **receipt)
                return dict(status=status, match_id=identity.hex, snapshot=view, **receipt)
            counts = await (await db.execute("""
                SELECT game,count(*) FROM matchmaking_searches WHERE batch_id IS NULL
                AND eligible_at<=now() AND expires_at>now() GROUP BY game
            """)).fetchall()
            if row[7] is None:
                return dict(status='idle', waiting=dict(counts), seated_elsewhere=row[-1])
            game, request, offer, accepted, ready, start_age, remaining, size, confirmed, ahead, cooldown, nickname = row[7:-2]
            status = ('starting' if ready else 'confirmed' if accepted else 'offered' if offer
                      else 'cooldown' if cooldown > 0 else 'queued')
            return dict(status=status, game=game, nickname=nickname, request_id=request, offer_id=offer,
                        seconds=max(0, cooldown if status == 'cooldown' else remaining),
                        can_cancel_start=bool(ready and start_age>=START_GRACE.total_seconds()),
                        size=size, confirmed=confirmed, position=ahead+1, waiting=dict(counts))

    async def act(self, player, command):
        async with self.pool.connection() as db, db.transaction():
            row = await (await db.execute("""
                SELECT m.checkpoint,m.status,m.turns FROM public_matches m JOIN public_participants p ON m.id=p.match_id
                WHERE p.player_id=%s AND m.id=%s FOR UPDATE OF m
            """, (player, UUID(command.match_id)))).fetchone()
            if not row or not await (await db.execute(
                    'SELECT 1 FROM public_participants WHERE player_id=%s AND match_id=%s',
                    (player, UUID(command.match_id)))).fetchone():
                raise DurableGameConflict('Match unavailable')
            checkpoint, status, turns = row
            key = (UUID(command.match_id), player, command.command_id)
            fingerprint = request_fingerprint(command)
            prior = await (await db.execute("""SELECT fingerprint FROM public_actions
                WHERE match_id=%s AND player_id=%s AND command_id=%s""", key)).fetchone()
            if prior == (fingerprint,):
                return
            if prior or status != 'playing' or checkpoint['data']['match_id'] != command.match_id:
                raise DurableGameConflict('Action unavailable')
            actor = f'user-{player}'
            if 'hatterika' in checkpoint:
                game = PublicHatterika.restore(checkpoint)
            else:
                host, game = _projection(checkpoint, {}, 0)
            # Check only this seat under the same lock as the timeout worker.
            # Recorded retries above remain valid even after the clock advances.
            turn = turns.get(str(game.users.index(actor) + 1))
            if turn and await db_now(db) >= turn['deadline']:
                raise DurableGameConflict('Turn expired')
            if isinstance(game, PublicHatterika):
                game.apply(actor, command)
                changed = True
            else:
                target = game.marriage_target or CallBreakCommandTarget(host, game)
                try:
                    target.authorize(actor)
                    validate_concurrency(target, actor, command)
                    before = target.revision
                    target.apply(actor, command)
                except (CommandAccessError, GameCommandRejected) as exc:
                    raise DurableGameConflict('Invalid public action') from exc
                changed = target.revision != before
            if changed:
                await db.execute("""UPDATE public_participants SET misses=0,last_seen=clock_timestamp()
                    WHERE player_id=%s AND match_id=%s""", (player, key[0]))
                await self._save(db, game, checkpoint, turns)
            await db.execute("""INSERT INTO public_actions(match_id,player_id,command_id,fingerprint)
                VALUES (%s,%s,%s,%s)""", (*key, fingerprint))

    @staticmethod
    async def _save(db, game, checkpoint, previous):
        match = UUID(game.match_id)
        humans = {f'user-{p}' for (p,) in await (await db.execute(
            'SELECT player_id FROM public_participants WHERE match_id=%s', (match,))).fetchall()}
        status = 'abandoned' if not humans else 'finished' if game.finished else 'playing'
        if isinstance(game, PublicHatterika):
            updated = game.checkpoint()
            if status != 'playing':
                await game.settle(db, humans)
            turns = game.schedule(previous, humans, await db_now(db)) if status == 'playing' else {}
        else:
            game.table.sync(game)
            updated = capture_checkpoint(game, table_revision=checkpoint['data']['table_revision'] + 1)
            if status != 'playing':
                await settle(db, game, humans)
            turns = schedule(game, previous, humans, await db_now(db)) if status == 'playing' else {}
        bots = [i for i, user in enumerate(game.users, 1) if user not in humans and not game.marriage_target]
        await db.execute("""UPDATE public_matches SET checkpoint=%s,status=%s,updated_at=clock_timestamp(),
            turns=%s,due_at=to_timestamp(%s),bot_seats=%s WHERE id=%s""",
            (Jsonb(updated), status, Jsonb(turns), next_deadline(turns), bots, match))

    @staticmethod
    async def _remove(db, game, player):
        if game.marriage_target:
            game.marriage_target.handle_player_leave(f'user-{player}')
        await db.execute("DELETE FROM public_participants WHERE player_id=%s AND match_id=%s",
                         (player, UUID(game.match_id)))

    async def _timeout(self, match):
        async with self.pool.connection() as db, db.transaction():
            row = await (await db.execute("""SELECT checkpoint,turns FROM public_matches
                WHERE id=%s AND status='playing' AND due_at<=clock_timestamp() FOR UPDATE SKIP LOCKED""",
                (match,))).fetchone()
            if not row:
                return
            checkpoint, turns = row
            if 'hatterika' in checkpoint:
                game = PublicHatterika.restore(checkpoint)
                auto = game.automatic
            else:
                host, game = _projection(checkpoint, {}, 0)
                def auto(seat):
                    automatic_move(host, game, seat)
            now = await db_now(db)
            # A pre-migration game has no clocks. Give everyone a fresh turn.
            if turns:
                seat = min(turns, key=lambda s: turns[s]['deadline'])
                turn = turns[seat]
                if now < turn['deadline']:
                    return
                player = UUID(game.users[int(seat)-1][5:])
                person = await (await db.execute("""SELECT misses,extract(epoch FROM last_seen)::float8
                    FROM public_participants WHERE player_id=%s AND match_id=%s FOR UPDATE""",
                    (player, match))).fetchone()
                if turn['bot']:
                    auto(seat)
                elif not person:
                    await self._remove(db, game, player)
                elif not _extend_reconnect(turn, person[1], now):
                    if person[0] + 1 >= MAX_MISSES:
                        await self._remove(db, game, player)
                    else:
                        auto(seat)
                        await db.execute("""UPDATE public_participants SET misses=misses+1
                            WHERE player_id=%s AND match_id=%s""", (player, match))
            await self._save(db, game, checkpoint, turns)

    async def exit(self, player, match):
        async with self.pool.connection() as db, db.transaction():
            row = await (await db.execute("""SELECT status,checkpoint,turns FROM public_matches
                WHERE id=%s FOR UPDATE""", (match,))).fetchone()
            if not row or not await (await db.execute(
                    'SELECT 1 FROM public_participants WHERE player_id=%s AND match_id=%s',
                    (player, match))).fetchone():
                return
            status, checkpoint, turns = row
            if status == 'playing':
                if 'hatterika' in checkpoint:
                    game = PublicHatterika.restore(checkpoint)
                else:
                    _, game = _projection(checkpoint, {}, 0)
                await self._remove(db, game, player)
                await self._save(db, game, checkpoint, turns)
            else:
                await db.execute("DELETE FROM public_participants WHERE player_id=%s AND match_id=%s",
                                 (player, match))
