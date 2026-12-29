"""Public game FIFO. The caller supplies authenticated UUIDs, never client time.

Unassigned searches are the incomplete batch. A live offer is the durable
notification intent; a ready batch is the start intent. Consumers must use
offer_id and batch id respectively for deduplication and recheck eligibility.
"""
import unicodedata
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import NamedTuple
from uuid import UUID

from app.moderation.content import validate_content
from app.player_blocks.service import policy_read_lock
from .inbox import PostgresInboxStore
from .social import NotificationProducer

INITIAL = timedelta(seconds=45)
REPLACEMENT = timedelta(seconds=30)
FORMATION = timedelta(minutes=3)
SEARCH = timedelta(minutes=30)
START_GRACE = timedelta(seconds=10)
START_TIMEOUT = timedelta(minutes=1)
COOLDOWN = timedelta(minutes=2)


def clean_nickname(value: str) -> str:
    name = unicodedata.normalize('NFKC', value).strip()
    if (not 2 <= len(name) <= 20 or not name[0].isalpha()
            or any(not (c.isalnum() or c in ' _-' or unicodedata.category(c).startswith('M')) for c in name)
            or name.casefold().split()[0] in ('bot', 'player')):
        raise ValueError('Invalid public nickname')
    return validate_content(' '.join(name.split()))


class Search(NamedTuple):
    request_id: UUID
    batch_id: int | None
    offer_id: UUID | None
    deadline: datetime | None
    accepted: bool
    ready_at: datetime | None


class MatchmakingQueue:
    game: str
    minimum: int
    maximum: int
    lock_id: int
    formation: timedelta

    def __init__(self, pool):
        self.pool = pool
        self.notifications = NotificationProducer(PostgresInboxStore(pool))

    async def join(self, player: UUID, request_id: UUID, *, nickname: str | None = None):
        return await self._advance(player, join=request_id,
                                   nickname=clean_nickname(nickname) if nickname is not None else None)

    async def respond(self, player: UUID, offer_id: UUID, *, accept: bool):
        return await self._advance(player, offer=offer_id, accept=accept)

    async def leave(self, player: UUID, request_id: UUID):
        return await self._advance(player, leave=request_id)

    async def tick(self):
        """Run on a timer even when there are no new requests."""
        await self._advance()

    @asynccontextmanager
    async def _locked(self):
        async with self.pool.connection() as db, db.transaction():
            # Never hold this lock while waiting for a player's response.
            await db.execute("SELECT pg_advisory_xact_lock(51045, %s)", (self.lock_id,))
            await policy_read_lock(db)
            yield db

    async def _release_stalled(self, db, now, player=None, leave=None):
        # Serialized with start_ready. A failed launch cannot reuse confirmations
        # after a cancellation or timeout. Preserve everyone else's FIFO position.
        batches = await (await db.execute("""
            SELECT b.id FROM matchmaking_batches b WHERE b.game=%s AND
              (b.ready_at<=%s OR (b.ready_at<=%s AND EXISTS (
                  SELECT FROM matchmaking_searches s WHERE s.batch_id=b.id
                    AND s.player_id=%s AND s.request_id=%s)))
        """, (self.game, now-START_TIMEOUT, now-START_GRACE, player, leave))).fetchall()
        for (batch,) in batches:
            await db.execute("""UPDATE matchmaking_searches SET batch_id=NULL,offer_id=NULL,
                deadline=NULL,accepted=false WHERE batch_id=%s""", (batch,))
            await db.execute("DELETE FROM matchmaking_batches WHERE id=%s", (batch,))

    async def start_ready(self, batch_id: int, create_match) -> bool:
        """Consume one ready roster atomically with the runtime's match write.

        create_match(db, batch_id, players) must persist the match on the
        supplied connection or raise. No network calls inside this transaction.
        """
        async with self._locked() as db:
            now, = await (await db.execute("SELECT clock_timestamp()")).fetchone()
            await self._release_stalled(db, now)
            rows = await (await db.execute("""
                SELECT s.player_id FROM matchmaking_searches s
                JOIN matchmaking_batches b ON b.id=s.batch_id
                JOIN users u ON u.id=s.player_id
                WHERE b.id=%s AND b.game=%s AND b.ready_at IS NOT NULL AND s.accepted
                  AND NOT u.deletion_pending AND NOT u.erased
                  AND (u.suspended_until IS NULL OR u.suspended_until<=now())
                  AND NOT EXISTS (SELECT 1 FROM public_participants WHERE player_id=s.player_id)
                  AND NOT game_seat_conflict(s.player_id)
                  AND NOT EXISTS (SELECT 1 FROM matchmaking_searches other WHERE other.batch_id=b.id
                                  AND social_blocked(s.player_id,other.player_id))
                ORDER BY s.position FOR UPDATE OF s, u
            """, (batch_id, self.game))).fetchall()
            if not self.minimum <= len(rows) <= self.maximum:
                # A block, account exit or competing game can invalidate a ready roster.
                # Release the other players at their old FIFO positions.
                await db.execute("""
                    UPDATE matchmaking_searches SET batch_id=NULL, offer_id=NULL, deadline=NULL, accepted=false
                    WHERE batch_id=%s AND EXISTS (
                        SELECT 1 FROM matchmaking_batches WHERE id=%s AND game=%s AND ready_at IS NOT NULL)
                """, (batch_id, batch_id, self.game))
                await db.execute("DELETE FROM matchmaking_batches WHERE id=%s AND game=%s AND ready_at IS NOT NULL", (batch_id, self.game))
                return False
            # Recheck after taking the user locks in a fresh READ COMMITTED snapshot.
            if await (await db.execute("SELECT 1 FROM users WHERE id=ANY(%s::uuid[]) AND game_seat_conflict(id)",
                                       ([row[0] for row in rows],))).fetchone():
                await db.execute("UPDATE matchmaking_batches SET ready_at=NULL,expires_at=now() WHERE id=%s", (batch_id,))
                return False
            await create_match(db, batch_id, tuple(row[0] for row in rows))
            await db.execute("DELETE FROM matchmaking_searches WHERE batch_id=%s", (batch_id,))
            await db.execute("DELETE FROM matchmaking_batches WHERE id=%s", (batch_id,))
            return True

    async def _advance(self, player=None, *, join=None, nickname=None, offer=None, accept=False, leave=None):
        async with self._locked() as db:
            now, = await (await db.execute("SELECT clock_timestamp()")).fetchone()
            await self._release_stalled(db, now, player, leave)
            await self._expire(db, now)
            if join is not None:
                # Serialize with private seat acquisition. Re-read occupancy after the lock.
                await db.execute('SELECT id FROM users WHERE id=%s FOR UPDATE', (player,))
                await db.execute("""
                    WITH joined AS (
                        INSERT INTO matchmaking_searches(player_id, request_id, eligible_at, expires_at, game, nickname)
                        SELECT id, %s, %s, %s, %s, %s FROM users WHERE id=%s AND NOT deletion_pending AND NOT erased
                          AND (suspended_until IS NULL OR suspended_until<=now())
                          AND NOT EXISTS (SELECT 1 FROM public_participants WHERE player_id=users.id)
                          AND NOT game_seat_conflict(users.id)
                          AND NOT EXISTS (SELECT 1 FROM matchmaking_join_requests
                                          WHERE player_id=users.id AND request_id=%s)
                        ON CONFLICT DO NOTHING
                        RETURNING player_id,request_id
                    )
                    INSERT INTO matchmaking_join_requests(player_id, request_id)
                    SELECT player_id, request_id FROM joined
                """, (join, now, now + SEARCH, self.game, nickname, player, join))
            elif offer is not None and accept:
                await db.execute("""
                    UPDATE matchmaking_searches SET accepted=true, missed=false
                    WHERE player_id=%s AND game=%s AND offer_id=%s AND NOT accepted AND deadline>%s
                """, (player, self.game, offer, now))
            elif leave is not None or offer is not None:
                await db.execute("""
                    DELETE FROM matchmaking_searches s WHERE player_id=%s AND game=%s
                      AND (request_id=%s OR (NOT accepted AND
                           (offer_id=%s OR (offer_id IS NULL AND expired_offer_id=%s))))
                      AND NOT EXISTS (SELECT 1 FROM matchmaking_batches b
                                      WHERE b.id=s.batch_id AND b.ready_at IS NOT NULL)
                """, (player, self.game, leave, offer, offer))
            await self._fill(db, now)
            if player is None:
                return None
            row = await (await db.execute("""
                SELECT s.request_id, s.batch_id, s.offer_id, s.deadline, s.accepted, b.ready_at
                FROM matchmaking_searches s LEFT JOIN matchmaking_batches b ON b.id=s.batch_id
                WHERE s.player_id=%s AND s.game=%s
            """, (player, self.game))).fetchone()
            return Search(*row) if row else None

    async def _expire(self, db, now):
        # Never recycle a roster after it has been handed off for game creation.
        await db.execute("""
            DELETE FROM matchmaking_searches s WHERE s.game=%s AND NOT EXISTS (
                SELECT 1 FROM matchmaking_batches WHERE id=s.batch_id AND ready_at IS NOT NULL
            ) AND (s.expires_at<=%s OR (s.missed AND NOT s.accepted AND s.deadline<=%s)
                OR game_seat_conflict(s.player_id)
                OR EXISTS (SELECT 1 FROM users WHERE id=s.player_id AND (deletion_pending OR erased OR suspended_until>now())))
        """, (self.game, now, now))
        missed = await (await db.execute("""
            SELECT player_id FROM matchmaking_searches
            WHERE game=%s AND NOT accepted AND deadline<=%s ORDER BY deadline, position
        """, (self.game, now))).fetchall()
        for (player,) in missed:
            await db.execute("""
                UPDATE matchmaking_searches SET position=DEFAULT, eligible_at=%s, missed=true, expired_offer_id=offer_id,
                    batch_id=NULL, offer_id=NULL, deadline=NULL WHERE player_id=%s
            """, (now + COOLDOWN, player))
        # A variable-size table deadline closes admission. Only players who confirmed in
        # time remain after the timeout pass, even when the worker wakes late.
        if self.minimum != self.maximum:
            await db.execute("""
                UPDATE matchmaking_batches b SET ready_at=%s
                WHERE game=%s AND ready_at IS NULL AND expires_at<=%s
                  AND (SELECT count(*) FROM matchmaking_searches s
                       WHERE s.batch_id=b.id AND s.accepted) BETWEEN %s AND %s
                  AND NOT EXISTS (
                      SELECT 1 FROM matchmaking_searches a JOIN matchmaking_searches other
                      ON a.batch_id=other.batch_id AND a.player_id<other.player_id
                      WHERE a.batch_id=b.id AND social_blocked(a.player_id, other.player_id))
            """, (now, self.game, now, self.minimum, self.maximum))
        # Accepted players keep their original priority if formation times out.
        await db.execute("""
            UPDATE matchmaking_searches SET batch_id=NULL, offer_id=NULL, deadline=NULL, accepted=false
            WHERE batch_id IN (
                SELECT b.id FROM matchmaking_batches b WHERE b.game=%s AND b.ready_at IS NULL AND
                (b.expires_at<=%s OR EXISTS (
                    SELECT 1 FROM matchmaking_searches a JOIN matchmaking_searches other
                    ON a.batch_id=other.batch_id AND a.player_id<other.player_id
                    WHERE a.batch_id=b.id AND social_blocked(a.player_id, other.player_id)
                ))
            )
        """, (self.game, now))
        await db.execute("""
            DELETE FROM matchmaking_batches b WHERE game=%s AND ready_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM matchmaking_searches WHERE batch_id=b.id)
        """, (self.game,))

    async def _fill(self, db, now):
        batches = await (await db.execute("""
            SELECT b.id, b.expires_at, bool_and(s.accepted),
                   array_agg(s.player_id::text ORDER BY s.position)
            FROM matchmaking_batches b JOIN matchmaking_searches s ON s.batch_id=b.id
            WHERE b.game=%s AND b.ready_at IS NULL GROUP BY b.id ORDER BY b.id
        """, (self.game,))).fetchall()
        for batch, expiry, confirmed, members in batches:
            if len(members) == self.maximum and confirmed:
                await db.execute("UPDATE matchmaking_batches SET ready_at=%s WHERE id=%s", (now, batch))
            elif len(members) < self.maximum:
                # Late Marriage arrivals share the original pair's deadline.
                deadline = expiry if self.minimum != self.maximum else now + REPLACEMENT
                if now < deadline <= expiry:
                    for player in await self._draw(db, members, now, deadline):
                        await self._offer(db, batch, player, deadline)

        # Fill older groups before opening another batch.
        while True:
            players = await self._draw(db, [], now, now + INITIAL)
            if len(players) < self.minimum:
                if not players:
                    return
                players = await self._compatible_group(db, now, now + INITIAL)
                if not players:
                    return
            batch, = await (await db.execute("""
                INSERT INTO matchmaking_batches(expires_at, game) VALUES (%s,%s) RETURNING id
            """, (now + self.formation, self.game))).fetchone()
            for player in players:
                await self._offer(db, batch, player, now + INITIAL)

    async def _compatible_group(self, db, now, deadline):
        # Only needed when greedy FIFO stalls. Try alternate combinations in
        # position order, keeping skipped players at their original positions.
        rows = await (await db.execute("""
            WITH eligible AS (
                SELECT player_id, position FROM matchmaking_searches
                WHERE game=%s AND batch_id IS NULL AND eligible_at<=%s AND expires_at>=%s
            )
            SELECT e.player_id, b.blocked_id FROM eligible e
            LEFT JOIN player_blocks b ON b.active AND b.blocker_id=e.player_id
                AND b.blocked_id IN (SELECT player_id FROM eligible)
            ORDER BY e.position
        """, (self.game, now, deadline))).fetchall()
        blocked = {player: set() for player, _ in rows}
        for player, other in rows:
            if other is not None:
                blocked[player].add(other)
                blocked[other].add(player)

        def choose(candidates, needed):
            if needed == 1:
                return candidates[:1] or None
            for i in range(len(candidates) - needed + 1):
                player = candidates[i]
                rest = [p for p in candidates[i+1:] if p not in blocked[player]]
                group = choose(rest, needed - 1)
                if group is not None:
                    return [player, *group]
            return None

        group = choose(list(blocked), self.minimum)
        if group and self.maximum > self.minimum:
            group.extend(await self._draw(db, group, now, deadline))
        return group

    async def _draw(self, db, members, now, deadline):
        selected = []
        for _ in range(self.maximum - len(members)):
            candidate = await (await db.execute("""
                SELECT player_id FROM matchmaking_searches q
                WHERE game=%s AND batch_id IS NULL AND eligible_at<=%s AND expires_at>=%s
                AND NOT EXISTS (SELECT 1 FROM unnest(%s::uuid[]) p WHERE
                    p=q.player_id OR social_blocked(p,q.player_id))
                ORDER BY position LIMIT 1
            """, (self.game, now, deadline, [UUID(str(p)) for p in members] + selected))).fetchone()
            if not candidate:
                break
            selected.append(candidate[0])
        return selected

    async def _offer(self, db, batch, player, deadline):
        offer_id, = await (await db.execute("""
            UPDATE matchmaking_searches SET batch_id=%s, offer_id=gen_random_uuid(), expired_offer_id=NULL, deadline=%s
            WHERE player_id=%s AND batch_id IS NULL
            RETURNING offer_id
        """, (batch, deadline, player))).fetchone()
        await self.notifications.enqueue_in_transaction(
            db, f'user-{player}', key=f'{self.game}-offer-{offer_id}', kind=f'{self.game}_match_offer',
            payload={'offer_id': str(offer_id), 'deadline': deadline.isoformat()},
        )
        await db.execute("""
            INSERT INTO push_deliveries(id,device_id,kind,room_id,event_key,action_key,expires_at)
            SELECT gen_random_uuid(),id,%s,'',%s,%s,%s FROM push_devices WHERE user_id=%s
            ON CONFLICT(device_id,event_key) DO NOTHING
        """, (f'{self.game}_match_offer', f'offer:{offer_id}', str(offer_id), deadline, player))
