"""Room Hatterika settles the final score of each match independently."""
from uuid import NAMESPACE_URL, uuid5

from app.ledger import GameLedgerAmount, GameLedgerResult
from .game import PRIZES, Table


def room_result(room: str, table: Table) -> GameLedgerResult | None:
    if not table.match or len(table.reveals) != len(PRIZES):
        return None
    if any(p.bot for p in table.seats):
        return None
    high = max(p.points for p in table.seats)
    winners = sum(p.points == high for p in table.seats)
    losers = len(table.seats) - winners
    if not winners or not losers:
        return None
    return GameLedgerResult(
        room_id=room, table_id=uuid5(NAMESPACE_URL, f'bhidne-ho:hatterika:{room}').hex,
        table_name='Hatterika!', game_id=table.match, game_type='hatterika',
        amounts=[GameLedgerAmount(player_id=p.user, amount=losers if p.points == high else -winners)
                 for p in table.seats],
    )
