import { config as defaults } from './config.ts';
import { deck, deal, rank, suit, type Action, type Difficulty, type Round } from './cards.ts';
import type { RoomSnapshot } from '../screens/LiveGameTable';

type Trick = NonNullable<RoomSnapshot['deal']>['tricks'][number];
export type CallBreak = Round & {
  game: 'callbreak';
  hands: string[][];
  bids: number[];
  won: number[];
  history: Trick[];
  trick: Trick;
  scores: number[];
  completed?: RoomSnapshot['deal_history'];
};
export function callBreak(difficulty: Difficulty, config = defaults()): CallBreak {
  let hands = deal(4, 13);
  for (
    let attempts = 0;
    attempts < 100 &&
    hands.some(
      (h) => (config.noSpades && !h.some((c) => suit(c) === 'S')) || (config.weak && !h.some((c) => rank(c) > 11))
    );
    attempts++
  )
    hands = deal(4, 13);
  return {
    game: 'callbreak',
    config,
    difficulty,
    turn: 0,
    winners: null,
    hands,
    bids: [],
    won: [0, 0, 0, 0],
    history: [],
    trick: { trick_number: 1, plays: [], complete: false },
    scores: [0, 0, 0, 0],
  };
}

function strength(card: string, lead: string) {
  return rank(card) + (suit(card) === 'S' ? 30 : suit(card) === lead ? 15 : 0);
}
export function legalCards(hand: string[], trick: Trick) {
  if (!trick.plays.length) return hand;
  const lead = suit(trick.plays[0].card);
  const high = Math.max(...trick.plays.map((p) => strength(p.card, lead)));
  const following = hand.filter((c) => suit(c) === lead);
  const beating = (following.length ? following : hand).filter((c) => strength(c, lead) > high);
  return beating.length ? beating : following.length ? following : hand;
}

export function playCallBreak(s: CallBreak, { command, payload }: Action) {
  const i = s.turn,
    hand = s.hands[i];
  if (s.bids.length < 4) {
    const bid = payload?.amount;
    if (command !== 'PLACE_BID' || !bid || !Number.isInteger(bid) || bid < 1 || bid > 13) return false;
    s.bids.push(bid);
    s.turn = (i + 1) % 4;
    return true;
  }
  const card = payload?.card;
  if (command !== 'PLAY_CARD' || !card || !legalCards(hand, s.trick).includes(card)) return false;
  hand.splice(hand.indexOf(card), 1);
  s.trick.plays.push({ player_id: i + 1, card });
  s.turn = (i + 1) % 4;
  if (s.trick.plays.length === 4) {
    const lead = suit(s.trick.plays[0].card);
    const winner = s.trick.plays.reduce((a, b) =>
      strength(a.card, lead) > strength(b.card, lead) ? a : b
    ).player_id;
    s.history.push({ ...s.trick, complete: true, winner });
    s.turn = winner - 1;
    s.won[s.turn]++;
    s.trick = { trick_number: s.history.length + 1, plays: [], complete: false };
    if (s.history.length === 13) {
      const scores = s.bids.map((bid, j) =>
        s.won[j] >= bid ? bid * 10 + (s.won[j] - bid) * (s.config.overtrick * 10) : -bid * 10
      );
      const completed = s.completed ?? [];
      completed.push({
        deal_number: completed.length + 1,
        complete: true,
        tricks: s.history,
        players: s.bids.map((bid, j) => ({
          player_id: j + 1,
          bid,
          tricks_won: s.won[j],
          score_tenths: scores[j],
        })),
      });
      s.completed = completed;
      s.scores = s.scores.map((total, j) => total + scores[j]);
      if (completed.length < s.config.deals) {
        Object.assign(s, callBreak(s.difficulty, s.config), { completed, scores: s.scores });
        return true;
      }
      s.winners = s.scores.flatMap((score, j) => (score === Math.max(...s.scores) ? [j] : []));
    }
  }
  return true;
}

export function callBot({ hands, turn, bids, won, trick, history, difficulty }: CallBreak): Action {
  const hand = hands[turn],
    easy = difficulty === 'easy';
  if (bids.length < 4) {
    const estimate = hand.reduce(
      (n, c) =>
        n + (rank(c) === 14 ? 1 : rank(c) === 13 ? 0.6 : rank(c) === 12 ? 0.3 : 0) + (suit(c) === 'S' ? 0.35 : 0),
      0
    );
    return {
      command: 'PLACE_BID',
      payload: { amount: easy ? 1 + Math.floor(Math.random() * 4) : Math.max(1, Math.round(estimate)) },
    };
  }
  const legal = legalCards(hand, trick);
  const played = new Set(history.flatMap((t) => t.plays.map((p) => p.card)));
  const lead = trick.plays.length ? suit(trick.plays[0].card) : '';
  const high = Math.max(...trick.plays.map((p) => strength(p.card, lead)));
  const value = (c: string) => {
    const cost = rank(c) + (suit(c) === 'S' ? 15 : 0);
    if (difficulty === 'hard' && won[turn] < bids[turn]) {
      if (lead && strength(c, lead) > high) return cost - 60;
      if (!lead && deckAbove(c).every((other) => played.has(other) || hand.includes(other))) return cost - 50;
    }
    return !lead && difficulty === 'normal' ? -rank(c) : cost;
  };
  const card = easy
    ? legal[Math.floor(Math.random() * legal.length)]
    : legal.reduce((a, b) => (value(a) <= value(b) ? a : b));
  return { command: 'PLAY_CARD', payload: { card } };
}

function deckAbove(c: string) {
  return deck.filter((other) => suit(other) === suit(c) && rank(other) > rank(c));
}

export function callView(s: CallBreak, revision: number): Partial<RoomSnapshot> {
  return {
    game: {
      revision,
      phase: s.bids.length < 4 ? 'BIDDING' : 'PLAYING',
      finished: false,
      winners: [],
      turn: { player_id: s.turn + 1 },
      current_trick: s.trick,
      scores_tenths: s.scores,
    },
    practiceDeals: s.config.deals,
    practiceOvertrick: s.config.overtrick,
    deal_history: s.completed,
    deal: {
      deal_number: (s.completed?.length ?? 0) + (s.winners ? 0 : 1),
      attempt: 1,
      dealer: 4,
      tricks_completed: s.history.length,
      tricks_required: 13,
      tricks: s.history,
      players: s.hands.map((hand, i) => ({
        player_id: i + 1,
        bid: s.bids[i] ?? null,
        tricks_won: s.won[i],
        cards_remaining: hand.length,
      })),
    },
    private: {
      hand: s.hands[0],
      legal_cards: s.turn === 0 && s.bids.length === 4 ? legalCards(s.hands[0], s.trick) : [],
      can_accept_hand: false,
      can_claim_redeal: false,
    },
  };
}
