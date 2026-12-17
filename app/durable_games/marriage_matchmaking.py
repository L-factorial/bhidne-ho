"""The first pair opens a single 90-second collection and confirmation window."""
from .matchmaking import INITIAL, MatchmakingQueue


class MarriageQueue(MatchmakingQueue):
    game = 'marriage'
    minimum = 2
    maximum = 5
    lock_id = 5
    formation = INITIAL
