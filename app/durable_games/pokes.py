"""Short-lived poke presentation over the durable table outbox, without engine edits."""
from typing import Annotated
from uuid import uuid5, NAMESPACE_URL
from pydantic import Field
from app.models.poke import PlayerPhraseInput
from app.models.table_social import TablePokePayload as ReactionPayload
from app.runtime.command_runtime import OutgoingEvent
from .checkpoint_store import user_uuid
from .checkpoints import canonical_json
from .executor import ExecutionResult
from .outbox import append_lane_events
from .queries import require_member, QueryAccessDenied
from .recovery import rebuild_hosted_game


class TablePokePayload(ReactionPayload):
    recipient_user_id: str | None = Field(default=None, min_length=1, max_length=128)


class Poke(PlayerPhraseInput):
    recipient_user_id: str | None = Field(default=None, min_length=1, max_length=128)
    recipient_player_id: Annotated[int, Field(strict=True, ge=1)] | None = None


class PokeConflict(ValueError):
    """The selected player or match is no longer current."""


def resolve_recipient(poke, seats, actor, expected_revision, current_revision):
    if actor not in seats:
        raise QueryAccessDenied('Take a seat before sending a poke.')
    if expected_revision is None or expected_revision > current_revision:
        raise PokeConflict('Invalid table revision.')
    if poke.recipient_player_id is None:
        if poke.recipient_user_id is not None:
            raise PokeConflict('Missing recipient seat.')
        return None
    recipient = next((user for user, seat in seats.items() if seat == poke.recipient_player_id), None)
    if recipient is None or recipient == actor:
        raise PokeConflict('Choose another occupied seat.')
    # A bid advances the revision without changing seats. Older clients only
    # identify the seat, so they still need an exact revision to avoid retargeting.
    if poke.recipient_user_id is None:
        if expected_revision != current_revision:
            raise PokeConflict('The table changed. Choose the player again.')
    elif poke.recipient_user_id != recipient:
        raise PokeConflict('The selected player changed seats.')
    return recipient


async def execute(claim, checkpoints):
    from .table_executor import _LobbyHost
    request, actor, connection = claim.entry.request, claim.entry.actor_id, claim.connection
    stored = await checkpoints.load_for_update(connection, claim.target.table_id)
    data = stored.checkpoint['data']
    host = _LobbyHost(8)
    game = host.game = rebuild_hosted_game(host, stored.checkpoint, receipt_snapshot=stored.receipt_snapshot).game
    detail = None
    try:
        await require_member(connection, claim.target.room_id, actor)
        poke = (TablePokePayload if request.command == 'send-reaction' else Poke).model_validate_json(canonical_json(request.payload))
        from app.moderation.policy import require_posting
        if request.command == 'send-reaction' and poke.reaction is None:
            raise ValueError('Choose a reaction.')
        if game.room_id != claim.target.room_id or game.ended or request.match_id != game.match_id:
            raise ValueError('The table changed. Reopen it before sending a poke.')
        users = game.table.next_seats if game.table.next_seats is not None else game.users
        seats = {u: game.flush_seats[u] if game.game_type == 'flush' else index+1
                 for index,u in enumerate(users) if u is not None and u not in game.departed}
        recipient = resolve_recipient(poke, seats, actor, request.expected_revision, data['table_revision'])
        if recipient:
            from app.player_blocks.service import require_contact
            await require_contact(connection,actor,recipient,lane=claim.entry.lane_id,sequence=claim.entry.sequence)
        timing = await (await connection.execute('''SELECT clock_timestamp(),created_at+interval '15 seconds'>clock_timestamp()
            FROM command_inbox WHERE lane_id=%s AND sequence=%s''',(claim.entry.lane_id,claim.entry.sequence))).fetchone()
        if not timing[1]:
            raise ValueError('This poke expired before it could be sent.')
        recent = await (await connection.execute('''SELECT 1 FROM command_inbox WHERE lane_id=%s AND actor_id=%s
            AND command IN ('send-poke','send-reaction') AND status='accepted' AND completed_at>clock_timestamp()-interval '1.5 seconds' LIMIT 1''',
            (claim.entry.lane_id,actor))).fetchone()
        if recent:
            raise ValueError('Give that poke a moment before sending another.')
        # Only valid sends consume the budget. Emoji reactions have no typed message.
        await require_posting(connection, actor, text=request.payload.get('text'), consume=True)
    except (ValueError,QueryAccessDenied) as error:
        detail = str(error)
    outcome=dict(command_id=request.command_id,status='rejected' if detail else 'accepted',revision=data['table_revision'])
    events=[]
    if detail:
        outcome['detail']=detail
    else:
        row=await (await connection.execute('''SELECT COALESCE(NULLIF(p.display_name,''),a.username)
            FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id LEFT JOIN account_credentials a ON a.user_id=u.id WHERE u.id=%s''',(user_uuid(actor),))).fetchone()
        event=dict(type='ROOM_POKE',id=uuid5(NAMESPACE_URL,canonical_json([str(claim.entry.lane_id),actor,request.command_id])).hex,
            room_id=claim.target.room_id,match_id=game.match_id,sender_id=actor,sender_player_id=seats[actor],
            sender_name=(row[0] if row else None) or f'Player {seats[actor]}',recipient_id=recipient,
            recipient_player_id=poke.recipient_player_id,scope='private' if recipient else 'table',text=poke.text,
            expires_at=int(timing[0].timestamp()*1000)+5000)
        if request.command == 'send-reaction':
            event.update(type='TABLE_REACTION', reaction=poke.reaction, scope='table')
            if poke.reaction != 'punchline':
                event.pop('text')
            # Original table reactions are public visuals for authorized table
            # viewers, including spectators. Private pokes retain their recipient.
            events.append(OutgoingEvent(event, None))
        else:
            events.append(OutgoingEvent(event,recipient))
        from .social_notices import notify
        await notify(connection,claim._store,actor=actor,recipients=[recipient] if recipient else list(seats),
            key=event['id'],kind='poke',payload=dict(room_id=game.room_id,table_id=str(claim.target.table_id),
                match_id=game.match_id,source_id=event['id']))
    events.append(OutgoingEvent(dict(type='TABLE_COMMAND_ACK',**outcome),actor))
    await append_lane_events(claim,events)
    await claim.complete(outcome)
    return ExecutionResult(claim.entry.lane_id,claim.entry.sequence,outcome)
