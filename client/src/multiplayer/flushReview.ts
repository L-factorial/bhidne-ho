import type { FlushView } from './flush';

type Settlement = NonNullable<FlushView['public']['settlement']>;
export type FlushReview = {
  round: number;
  winners: string[];
  hands: { player_id: string; cards: string[] }[];
  settlement?: Settlement;
};

export function flushCardId(card: { rank: number; suit: string }) {
  const faces: Record<number, string> = {11:'J', 12:'Q', 13:'K', 14:'A'};
  return String(faces[card.rank] ?? card.rank) + card.suit;
}

// Retain only public results. A new deal can arrive before a guest closes
// the overlay, or even between two successive reads of the table.
export function flushReview(view: FlushView, firstRound: number, previous?: FlushReview): FlushReview | undefined {
  const { round_number: round, settlement, round_results } = view.public;
  if (settlement) {
    return {
      round, winners: settlement.winner_ids, settlement,
      hands: settlement.shown_hands.map(hand => ({player_id: hand.player_id, cards: hand.cards.map(flushCardId)})),
    };
  }
  const last = round_results.at(-1);
  if (!last || last.round_number < firstRound || last.round_number !== round - 1) return;
  if (previous?.round === last.round_number) return previous;
  return { round: last.round_number, winners: last.winner_ids, hands: view.previous_shown_hands ?? [] };
}
