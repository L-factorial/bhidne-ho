import type { Change, Player, Table } from '../hatterika/table';
import { assignBots, botName, restoreBots, seatPortraits, type Bot } from './bots.ts';

// Keep identities separate from the pre-shuffled bid orders in bots.
// Reserve all four seats so resizing a table never renames an opponent.
export type PracticeTable = { table: Table; deck: number[]; bots: number[][]; roster: Bot[] };

export function restorePractice(state: PracticeTable): PracticeTable {
  return { ...state, roster: restoreBots(state.roster, 4) };
}

export function practiceView({ table, roster }: PracticeTable, me: string, profile?: string | null): Table {
  const avatars = seatPortraits(roster, profile);
  return {
    ...table,
    players: table.players.map((seat, i) => ({
      ...seat,
      name: i ? botName(roster[i - 1], me) : me,
      avatar: avatars[i],
    })),
  };
}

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

export function lobby(count = 4, roster = assignBots(4, '')): PracticeTable {
  return {
    roster,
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
  const { table: t } = state;
  const n = t.players.length;
  if (!t.match || t.finished) {
    if (kind === 'bot' && n < 5) return lobby(n + 1, state.roster);
    if (kind === 'remove_bot' && n > 2) return lobby(n - 1, state.roster);
    if (kind !== 'start') return state;
    const hand = Array.from({ length: 15 }, (_, i) => i + 1);
    const prizes = shuffled([...hand.slice(0, 10), -1, -2, -3, -4, -5]);
    // Commit each bot's entire bid order before the first human selection.
    return {
      roster: state.roster,
      deck: prizes,
      bots: t.players.slice(1).map(() => shuffled([...hand])),
      table: {
        ...t,
        match: String(t.games + 1),
        finished: false,
        rounds: [],
        card: prizes[0],
        hand,
        players: t.players.map((p) => ({ ...p, winner: false, points: 0, locked: false })),
      },
    };
  }
  if (kind !== 'bid' || t.bid !== null || !card || !t.hand.includes(card)) return state;
  return lock(state, 0, card);
}

// Shuffle the seats independently of the cards. Separate the deadlines so two
// bots cannot appear to play at the same instant on an active table.
export function botSchedule(table: Table) {
  const pending = table.players.flatMap((p, i) => (p.bot && !p.locked ? [i] : []));
  let delay = 0;
  return shuffled(pending).map((seat, i) => {
    delay += (i === 0 ? 800 : 350) + Math.floor(Math.random() * 451);
    return { seat, delay };
  });
}

export function lockBot(state: PracticeTable, seat: number) {
  if (!state.table.players[seat]?.bot || !state.deck.length) return state;
  return lock(state, seat, state.table.bid);
}

function lock(state: PracticeTable, seat: number, card: number | null): PracticeTable {
  const { table: t, bots, deck } = state;
  if (t.players[seat].locked) return state;
  const locked = t.players.map((p, i) => (i === seat ? { ...p, locked: true } : p));
  if (card === null || !locked.every((p) => p.locked)) {
    return { ...state, table: { ...t, players: locked, bid: card } };
  }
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
    locked: false,
    winner: finished && scores[i] === Math.max(...scores),
    last: finished ? scores[i] : p.last,
    total: p.total + (finished ? scores[i] : 0),
  }));
  return {
    roster: state.roster,
    bots: bots.map((hand) => hand.slice(1)),
    deck: deck.slice(1),
    table: {
      ...t,
      players,
      finished,
      games: t.games + Number(finished),
      bid: null,
      card: deck[1] ?? null,
      carry: !finished && recipient === null ? value : 0,
      hand: t.hand.filter((v) => v !== card),
      rounds: [...t.rounds, reveal],
    },
  };
}
