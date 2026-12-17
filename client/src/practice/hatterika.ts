import type { Change, Player, Table } from '../hatterika/table';

export type PracticeTable = { table: Table; deck: number[]; bots: number[][] };

function player(index: number): Player {
  return {
    id: String(index),
    name: String(index),
    bot: index > 0,
    locked: false,
    avatar: null,
    points: 0,
    last: 0,
    total: 0,
    winner: false,
  };
}

function shuffled(cards: number[]) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function lobby(count = 4): PracticeTable {
  return {
    deck: [],
    bots: [],
    table: {
      version: '',
      match: '',
      games: 0,
      host: true,
      seated: true,
      finished: false,
      players: Array.from({ length: count }, (_, i) => player(i)),
      hand: [],
      card: null,
      carry: 0,
      bid: null,
      rounds: [],
    },
  };
}

export function practiceMove(state: PracticeTable, kind: Change | 'bid', card?: number): PracticeTable {
  const { table: t, bots, deck } = state;
  const n = t.players.length;
  if (!t.match || t.finished) {
    if (kind === 'bot' && n < 5) return lobby(n + 1);
    if (kind === 'remove_bot' && n > 2) return lobby(n - 1);
    if (kind !== 'start') return state;
    const hand = Array.from({ length: 15 }, (_, i) => i + 1);
    const prizes = shuffled([...hand.slice(0, 10), -1, -2, -3, -4, -5]);
    // Commit each bot's entire bid order before the first human selection.
    return {
      deck: prizes,
      bots: t.players.slice(1).map(() => shuffled([...hand])),
      table: {
        ...t,
        match: String(t.games + 1),
        finished: false,
        rounds: [],
        card: prizes[0],
        hand,
        players: t.players.map((p) => ({ ...p, winner: false, points: 0, locked: p.bot })),
      },
    };
  }
  if (kind !== 'bid' || !card || !t.hand.includes(card)) return state;
  const bids = [card, ...bots.map((hand) => hand[0])];
  const unique = bids.filter((v) => bids.indexOf(v) === bids.lastIndexOf(v));
  const value = deck[0] + t.carry;
  const index =
    unique.length && value ? bids.indexOf(value > 0 ? Math.max(...unique) : Math.min(...unique)) : -1;
  const recipient = t.players[index]?.id ?? null;
  const reveal = {
    card: deck[0],
    value,
    recipient,
    bids: Object.fromEntries(bids.map((v, i) => [String(i), v])),
  };
  const finished = deck.length === 1;
  const scores = t.players.map((p, i) => p.points + (i === index ? value : 0));
  const players = t.players.map((p, i) => ({
    ...p,
    points: scores[i],
    locked: p.bot && !finished,
    winner: finished && scores[i] === Math.max(...scores),
    last: finished ? scores[i] : p.last,
    total: p.total + (finished ? scores[i] : 0),
  }));
  return {
    bots: bots.map((hand) => hand.slice(1)),
    deck: deck.slice(1),
    table: {
      ...t,
      players,
      finished,
      games: t.games + Number(finished),
      card: deck[1] ?? null,
      carry: !finished && recipient === null ? value : 0,
      hand: t.hand.filter((v) => v !== card),
      rounds: [...t.rounds, reveal],
    },
  };
}
