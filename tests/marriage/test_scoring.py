from dataclasses import replace

import pytest

from marriage import (MarriageGameEngine, MarriageRules, PhysicalCard, Rank, Suit,
                      PlayerState, Meld, MeldType, QualificationRoute, GameStatus)
from marriage.maal import maal_view
from marriage.scoring import calculate_scores, score_items
from marriage.scoring_rules import ScoringRules, SCORING_PRESETS


def card(rank, pack=0, suit=Suit.HEARTS):
    return PhysicalCard.standard(suit, Rank(rank), pack)


HOUSE = replace(SCORING_PRESETS['house'], initial_tunnela_declaration=False)


def score(hand, rules=HOUSE, seen=True, melds=()):
    player = PlayerState('a', tuple(hand), shown_melds=melds,
                         committed_card_ids=frozenset(i for m in melds for i in m.card_ids), has_seen_maal=seen)
    return score_items(player, maal_view(card(8, 2), MarriageRules()), rules)


def test_best_disjoint_marriages_duplicates_and_man():
    hand = [card(r, p) for r in (7, 8, 9) for p in (0, 1)] + [PhysicalCard.man(0)]
    items = score(hand)
    assert [(i.label, i.count, i.points) for i in items] == [('Marriage', 2, 25), ('Man', 1, 2)]
    # If custom marriage totals are lower, individual Maal must win instead.
    items = score(hand, replace(HOUSE, marriage=(0, 0, 0)))
    assert sum(i.points for i in items) == 20
    assert all(i.label != 'Marriage' for i in items)
    assert sum(i.points for i in score(hand, SCORING_PRESETS['simple'])) == 16


def test_tunnela_scope_eligibility_and_additive_bonus():
    hand = [card(7, p) for p in range(3)]
    meld = Meld(MeldType.TUNNELA, tuple(c.card_id for c in hand))
    assert sum(i.points for i in score(hand)) == 10
    assert sum(i.points for i in score(hand, melds=(meld,))) == 15
    assert sum(i.points for i in score(hand, replace(HOUSE, tunnela_scope='hand'))) == 15
    assert sum(i.points for i in score(hand, replace(HOUSE, tunnela_scope='off'), melds=(meld,))) == 10
    assert score(hand, seen=False, melds=(meld,)) == ()
    assert sum(i.points for i in score(hand, replace(HOUSE, maal_requires_seen=False), seen=False, melds=(meld,))) == 15


@pytest.mark.parametrize('count', [2, 3, 4, 5])
@pytest.mark.parametrize('requires_seen', [True, False])
def test_settlement_is_zero_sum_and_uses_selected_policy(count, requires_seen):
    rules = replace(ScoringRules(), seen_payment=4, unseen_payment=12, dublee_win_bonus=6,
                    maal_requires_seen=requires_seen)
    engine = MarriageGameEngine(tuple(str(i) for i in range(count)), rules=MarriageRules(scoring=rules))
    assert engine.get_scores() is None
    assert engine.get_public_view().scores is None
    players = tuple(PlayerState(str(i), (PhysicalCard.man(i),) if i < 3 else (),
                                has_seen_maal=i % 2 == 0,
                                route=QualificationRoute.DUBLEE if i == 0 else QualificationRoute.UNQUALIFIED)
                    for i in range(count))
    # A small trusted valuation fixture; legal finish paths are tested through the adapter.
    state = replace(engine.get_state(), status=GameStatus.FINISHED, winner='0', tiplu=card(8, 2), players=players)
    result = calculate_scores(state)
    assert sum(p.net_points for p in result.players) == 0
    assert sum(p.maal_net for p in result.players) == 0
    assert sum(p.winner_payment for p in result.players) == 0
    for p in result.players[1:]:
        assert p.winner_payment == -(4 if p.has_seen_maal else 12) - 6
        assert p.net_points == count * p.maal_points - result.total_maal + p.winner_payment
    assert calculate_scores(replace(state, status=GameStatus.IN_PROGRESS)) is None


def test_ace_neighbors_and_suit_specific_maal():
    player = PlayerState('a', (card(13), card(14), card(2), card(14, 1, Suit.SPADES)), has_seen_maal=True)
    items = score_items(player, maal_view(card(14, 2), MarriageRules()), ScoringRules())
    assert [(i.label, i.points) for i in items] == [('Marriage', 10)]


@pytest.mark.parametrize('value', [{'tiplu': [1, 2]}, {'tiplu': [True, 2, 3]}, {'seen_payment': -1},
                                  {'man': [0, 0, 1001]}, {'tunnela_scope': 'secret'},
                                  {'maal_requires_seen': 1}, {'unseen_payment': '10'}, {'other': 3}])
def test_invalid_rules_rejected(value):
    with pytest.raises(ValueError):
        ScoringRules.from_dict(value)


def test_score_evidence_uses_owned_disjoint_cards_except_additive_tunnela():
    hand = [card(r, p) for r in (7, 8, 9) for p in (0, 1, 2)] + [PhysicalCard.man(0)]
    items = score(hand, replace(HOUSE, tunnela_scope='hand'))
    owned = {c.card_id for c in hand}
    base_ids = [i for item in items if item.label != 'Tunnela bonus' for i in item.card_ids]
    assert len(base_ids) == len(set(base_ids))
    assert set(base_ids) == owned
    for item in items:
        assert set(item.card_ids) <= owned
        assert len(item.card_ids) == item.count * (3 if item.label in ('Marriage', 'Tunnela bonus') else 1)
    assert score(hand, seen=False) == ()
    # Favor individual Maal; those witnesses must also use each physical card once.
    individual = score(hand, replace(HOUSE, marriage=(0, 0, 0), tunnela_scope='off'))
    assert {i for item in individual for i in item.card_ids} == owned
    assert len([i for item in individual for i in item.card_ids]) == len(owned)


@pytest.mark.parametrize('tiplu_suit,alter_suit', [
    (Suit.HEARTS, Suit.DIAMONDS), (Suit.DIAMONDS, Suit.HEARTS),
    (Suit.SPADES, Suit.CLUBS), (Suit.CLUBS, Suit.SPADES),
])
@pytest.mark.parametrize('count', [1, 2, 3])
def test_alter_totals_are_configurable_and_have_card_evidence(tiplu_suit, alter_suit, count):
    held = tuple(card(8, p, alter_suit) for p in range(count))
    player = PlayerState('a', held, has_seen_maal=True)
    maal = maal_view(card(8, 2, tiplu_suit), MarriageRules())
    items = score_items(player, maal, ScoringRules())
    assert [(i.label, i.count, i.points) for i in items] == [('Alter', count, count)]
    assert set(items[0].card_ids) == {c.card_id for c in held}
    custom = replace(ScoringRules(), alter=(2, 5, 10))
    assert score_items(player, maal, custom)[0].points == custom.alter[count-1]
    assert score_items(player, maal, replace(custom, alter=(0, 0, 0))) == ()
    assert score_items(replace(player, has_seen_maal=False), maal, custom) == ()
    assert score_items(replace(player, has_seen_maal=False), maal,
                       replace(custom, maal_requires_seen=False))[0].points == custom.alter[count-1]


def test_alter_excludes_opposite_colour_and_neighbours_and_preserves_old_rules():
    held = (card(8, 0, Suit.SPADES), card(8, 0, Suit.CLUBS),
            card(7, 0, Suit.DIAMONDS), card(9, 0, Suit.DIAMONDS))
    assert score(held) == ()
    assert ScoringRules.from_dict({'tiplu': [3, 8, 15]}).alter == (0, 0, 0)
    assert ScoringRules.from_dict({'alter': [1, 3, 5]}).alter == (1, 3, 5)
    for value in ([1, 2], [1, True, 3], [-1, 2, 3], [1, 2, 1001]):
        with pytest.raises(ValueError):
            ScoringRules.from_dict({'alter': value})


def test_alter_tunnela_bonus_is_additive_and_settlement_stays_zero_sum():
    held = tuple(card(8, p, Suit.DIAMONDS) for p in range(3))
    rules = replace(HOUSE, tunnela_scope='hand')
    items = score(held, rules)
    assert [(i.label, i.points) for i in items] == [('Alter', 3), ('Tunnela bonus', 5)]
    engine = MarriageGameEngine(('a', 'b'), rules=MarriageRules(scoring=rules))
    state = replace(engine.get_state(), status=GameStatus.FINISHED, winner='a', tiplu=card(8, 2),
                    players=(PlayerState('a', held, has_seen_maal=True), PlayerState('b', ())))
    result = calculate_scores(state)
    assert result.total_maal == 8
    assert sum(p.net_points for p in result.players) == 0

def test_standard_four_player_settlement():
    game = MarriageGameEngine(('a', 'b', 'c', 'd'))
    players = (
        PlayerState('a', (card(7), card(8), card(9)), has_seen_maal=True),
        PlayerState('b', (card(8, 1), card(7, 1)), has_seen_maal=True),
        PlayerState('c', (card(9, 1), card(8, 0, Suit.DIAMONDS)), has_seen_maal=True),
        PlayerState('d', (card(7, 2), PhysicalCard.man(0)), has_seen_maal=False),
    )
    result = calculate_scores(replace(game.get_state(), status=GameStatus.FINISHED,
                                      winner='a', tiplu=card(8, 2), players=players))
    assert result.total_maal == 18
    assert [p.maal_points for p in result.players] == [10, 5, 3, 0]
    assert [p.maal_net for p in result.players] == [22, 2, -6, -18]
    assert [p.winner_payment for p in result.players] == [16, -3, -3, -10]
    assert [p.net_points for p in result.players] == [38, -1, -9, -28]
    assert sum(p.net_points for p in result.players) == 0


def test_standard_scoring_counts_each_marriage_once_and_ordinary_maal_at_one():
    hand = [card(r, p) for r in (7, 8, 9) for p in (0, 1)] + [PhysicalCard.man(0)]
    items = score(hand, ScoringRules())
    assert [(i.label, i.points) for i in items] == [('Marriage', 20), ('Man', 1)]
    assert ScoringRules().dublee_win_bonus == ScoringRules().tunnela_bonus == 0
