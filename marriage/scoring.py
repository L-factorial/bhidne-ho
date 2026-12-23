"""Deterministic final-round points. Never expose unfinished hand valuations."""
from collections import Counter
from dataclasses import dataclass

from .cards import CardIdentity, Suit
from .enums import GameStatus, MeldType, QualificationRoute
from .maal import maal_view
from .scoring_rules import ScoringRules


@dataclass(frozen=True)
class ScoreItem:
    label: str
    count: int
    points: int
    card_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class PlayerScore:
    player_id: str
    has_seen_maal: bool
    eligible: bool
    items: tuple[ScoreItem, ...]
    maal_points: int
    maal_net: int
    winner_payment: int
    net_points: int


@dataclass(frozen=True)
class RoundScore:
    winner: str
    rules: ScoringRules
    total_maal: int
    players: tuple[PlayerScore, ...]


def score_items(player, maal, rules):
    if rules.maal_requires_seen and not player.has_seen_maal:
        return ()
    faces = Counter(c.identity for c in player.hand)
    counts = [faces[maal.tiplu], faces[maal.jhiplu], faces[maal.poplu]] if maal else [0, 0, 0]
    tables = [rules.tiplu, rules.jhiplu, rules.poplu]
    def value(table, count):
        return table[count - 1] if count else 0
    # Find the highest-valued disjoint grouping. Marriage replaces its three
    # constituent cards; it never also receives their individual points.
    marriage_count = max(range(min(counts) + 1), key=lambda n:
                         value(rules.marriage, n) + sum(value(t, c - n) for t, c in zip(tables, counts)))
    items = []
    by_face = {}
    for card in sorted(player.hand, key=lambda c: c.card_id):
        by_face.setdefault(card.identity, []).append(card.card_id)
    if marriage_count:
        ids = tuple(i for face in (maal.tiplu, maal.jhiplu, maal.poplu) for i in by_face[face][:marriage_count])
        items.append(ScoreItem("Marriage", marriage_count, value(rules.marriage, marriage_count), ids))
    for label, table, count in zip(("Tiplu", "Jhiplu", "Poplu", "Man"),
                                  (*tables, rules.man), (*[c - marriage_count for c in counts], faces[None])):
        if count:
            face = None if label == "Man" else {"Tiplu": maal.tiplu, "Jhiplu": maal.jhiplu, "Poplu": maal.poplu}[label]
            offset = 0 if label == "Man" else marriage_count
            items.append(ScoreItem(label, count, value(table, count), tuple(by_face[face][offset:offset + count])))
    if maal:
        alternate_suit = {Suit.HEARTS: Suit.DIAMONDS, Suit.DIAMONDS: Suit.HEARTS,
                          Suit.SPADES: Suit.CLUBS, Suit.CLUBS: Suit.SPADES}[maal.tiplu.suit]
        alter = CardIdentity(alternate_suit, maal.tiplu.rank)
        count = faces[alter]
        if count and value(rules.alter, count):
            items.append(ScoreItem("Alter", count, value(rules.alter, count), tuple(by_face[alter])))
    bonus_melds = player.initial_tunnelas if rules.initial_tunnela_declaration else player.shown_melds
    use_declarations = rules.tunnela_scope != "off" and (rules.initial_tunnela_declaration or rules.tunnela_scope == "shown")
    tunnelas = (sum(m.meld_type is MeldType.TUNNELA for m in bonus_melds)
                if use_declarations else
                sum(count == 3 for face, count in faces.items() if face is not None)
                if rules.tunnela_scope == "hand" else 0)
    if tunnelas and rules.tunnela_bonus:
        ids = (tuple(i for m in bonus_melds if m.meld_type is MeldType.TUNNELA for i in m.card_ids)
               if rules.initial_tunnela_declaration or rules.tunnela_scope == "shown" else
               tuple(i for face, cards in by_face.items() if face is not None and len(cards) == 3 for i in cards))
        items.append(ScoreItem("Tunnela bonus", tunnelas, tunnelas * rules.tunnela_bonus, ids))
    return tuple(items)


def calculate_scores(state) -> RoundScore | None:
    """Final holdings include committed melds, exclude stock/discard/indicator.

    Maal settles pairwise. Each loser additionally pays the winner the selected
    seen/unseen rate and (when applicable) Dublee win bonus. Positive net wins.
    """
    if state.status is not GameStatus.FINISHED or state.winner is None:
        return None
    rules = state.config.rules.scoring
    maal = maal_view(state.tiplu, state.config.rules) if state.tiplu else None
    items = [score_items(p, maal, rules) for p in state.players]
    points = [sum(item.points for item in row) for row in items]
    total = sum(points)
    winner = next(p for p in state.players if p.player_id == state.winner)
    extra = rules.dublee_win_bonus if winner.route is QualificationRoute.DUBLEE and not state.won_by_fold else 0
    payments = [0 if p.player_id == state.winner else
                -(rules.seen_payment if p.has_seen_maal else rules.unseen_payment) - extra for p in state.players]
    payments[state.config.player_ids.index(state.winner)] = -sum(payments)
    rows = tuple(PlayerScore(p.player_id, p.has_seen_maal, not rules.maal_requires_seen or p.has_seen_maal,
                             items[i], points[i], len(points) * points[i] - total, payments[i],
                             len(points) * points[i] - total + payments[i]) for i, p in enumerate(state.players))
    return RoundScore(state.winner, rules, total, rows)
