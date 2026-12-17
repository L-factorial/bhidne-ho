export type Difficulty = 'easy' | 'normal' | 'hard';
export type Game = 'callbreak' | 'marriage' | 'flush';
export type Action = {
  command: string;
  payload?: {
    amount?: number;
    card?: string;
    source?: string;
    card_id?: string;
    melds?: unknown;
    pairs?: unknown;
    winning_pair?: unknown;
    discard_card_id?: string;
  };
};
export type Round = {
  config: import('./config.ts').Config;
  turn: number;
  winners: number[] | null;
  difficulty: Difficulty;
};
export const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const deck = ['S', 'H', 'C', 'D'].flatMap((s) => ranks.map((r) => r + s));
export const rank = (card: string) => ranks.indexOf(card.slice(0, -1)) + 2;
export const suit = (card: string) => card.slice(-1);
export function shuffle<T>(cards: T[]) {
  const copy = cards.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
export function deal(count: number, size: number) {
  const cards = shuffle(deck);
  return Array.from({ length: count }, (_, i) => cards.slice(i * size, (i + 1) * size));
}
