"""Exactly four confirmations, with separate offers for replacements."""
from .matchmaking import FORMATION, MatchmakingQueue


class CallBreakQueue(MatchmakingQueue):
    game = 'callbreak'
    minimum = maximum = 4
    lock_id = 4
    formation = FORMATION
