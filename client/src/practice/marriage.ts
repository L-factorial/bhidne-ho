import { config as defaults } from './config.ts';
import type {
  MarriageCard as Card,
  MarriageMeld,
  MarriageWinningMeld,
  MarriageMove,
  MarriageActions,
  MarriageScores,
  MarriageScoringRules,
} from '../multiplayer/marriage';
import type { RoomSnapshot } from '../screens/LiveGameTable';
import { maalChoices, maalOptions } from '../multiplayer/maalProgress.ts';
import {
  isMarriageWild,
  marriageWinChoices,
  normalFinishProgress,
  type SeenMaal,
} from '../multiplayer/marriageFinishProgress.ts';
import { deck, rank, suit, shuffle, type Action, type Difficulty, type Round } from './cards.ts';

type Seat = {
  hand: Card[];
  mustFinish?: boolean;
  declared?: MarriageMeld[];
  shown: MarriageMeld[];
  route: 'unqualified' | 'normal' | 'dublee';
  seen: boolean;
  first: boolean;
  folded: boolean;
};
export type Marriage = Round & {
  game: 'marriage';
  seats: Seat[];
  stock: Card[];
  discard: Card[];
  tiplu: Card | null;
  moves: MarriageMove[];
  declaring?: boolean;
  winning?: MarriageWinningMeld[];
};
export function marriage(difficulty: Difficulty, count: number, config = defaults()): Marriage {
  const cards: Card[] = [];
  for (let i = 0; i < 3; i++) {
    for (const face of deck)
      cards.push({
        card_id: 'D' + i + ':' + face,
        rank: rank(face),
        suit: suit(face),
        deck_index: i,
        card_type: 'standard',
      });
    cards.push({ card_id: 'MAN:' + i, rank: null, suit: null, deck_index: null, card_type: 'man' });
  }
  const stock = shuffle(cards);
  const seats = Array.from(
    { length: count },
    (): Seat => ({
      hand: stock.splice(0, 21),
      shown: [],
      route: 'unqualified',
      seen: false,
      first: true,
      folded: false,
    })
  );
  if (config.declarations) for (const p of seats.slice(1)) p.declared = tunnelas(p.hand);
  return {
    declaring: config.declarations,
    game: 'marriage',
    config,
    difficulty,
    turn: 0,
    winners: null,
    seats,
    stock,
    discard: [stock.pop()!],
    tiplu: null,
    moves: [],
  };
}

function maal(s: Marriage, seat: Seat): SeenMaal | null {
  if (!seat.seen || !s.tiplu) return null;
  const r = s.tiplu.rank!,
    suit = s.tiplu.suit!;
  return {
    tiplu: { rank: r, suit },
    jhiplu: { rank: r === 2 ? 14 : r - 1, suit },
    poplu: { rank: r === 14 ? 2 : r + 1, suit },
  };
}
function tunnelas(hand: Card[]): MarriageMeld[] {
  const faces = new Map<string, string[]>();
  for (const c of hand)
    if (c.rank) {
      const key = c.rank + ':' + c.suit;
      faces.set(key, [...(faces.get(key) ?? []), c.card_id]);
    }
  return [...faces.values()]
    .filter((ids) => ids.length === 3)
    .map((card_ids) => ({ meld_type: 'tunnela', card_ids }));
}
function protectedIds(p: Seat) {
  return p.declared?.flatMap((g) => g.card_ids) ?? [];
}
function freeCards(p: Seat) {
  const locked = new Set([...protectedIds(p), ...p.shown.flatMap((g) => g.card_ids)]);
  return p.hand.filter((c) => !locked.has(c.card_id));
}
function sameFace(a: Card, b: Card) {
  return a.rank !== null && a.rank === b.rank && a.suit === b.suit;
}
function actions(s: Marriage): MarriageActions {
  const p = s.seats[s.turn],
    draw = p.hand.length === 21;
  if (s.declaring)
    return { kinds: ['declare_tunnelas'], drawable_sources: [], discardable_card_ids: [], blocked_sources: [] };
  const kinds = ['fold'],
    sources = ['stock'];
  if (!draw && p.route === 'dublee' && p.mustFinish) {
    return { kinds: ['finish', 'fold'], drawable_sources: [], discardable_card_ids: [], blocked_sources: [] };
  }
  if (draw) kinds.push('draw');
  else kinds.push('discard', 'finish');
  if (!p.shown.length && (!draw || p.first)) {
    kinds.push('show_initial_melds');
    if (s.seats.length >= 4) kinds.push('show_dublees');
  }
  if (
    draw &&
    s.discard.length &&
    (p.route !== 'dublee' || freeCards(p).some((c) => sameFace(c, s.discard.at(-1)!)))
  )
    sources.push('discard');
  return {
    kinds,
    drawable_sources: draw ? sources : [],
    blocked_sources: [],
    discardable_card_ids: draw ? [] : freeCards(p).map((c) => c.card_id),
  };
}
function replenish(s: Marriage) {
  const top = s.discard.pop();
  s.stock.unshift(...shuffle(s.discard));
  s.discard = top ? [top] : [];
}
function advance(s: Marriage) {
  do {
    s.turn = (s.turn + 1) % s.seats.length;
  } while (s.seats[s.turn].folded);
  if (s.seats.filter((p) => !p.folded).length === 1) s.winners = [s.turn];
}
export function playMarriage(s: Marriage, { command, payload }: Action, revision: number) {
  const p = s.seats[s.turn],
    player_id = String(s.turn + 1),
    allowed = actions(s);
  const move = (kind: MarriageMove['kind'], card: Card | null, source: MarriageMove['source']) => {
    s.moves.push({ kind, player_id, revision, sequence: revision, card, source });
    if (s.moves.length > 40) s.moves.shift();
  };
  if (s.declaring) {
    const groups = payload?.melds;
    if (command !== 'DECLARE_TUNNELAS' || !Array.isArray(groups)) return false;
    const available = tunnelas(p.hand);
    const declared = available.filter((g) =>
      groups.some(
        (d) =>
          d?.meld_type === 'tunnela' &&
          Array.isArray(d.card_ids) &&
          d.card_ids.length === 3 &&
          g.card_ids.every((id) => d.card_ids.includes(id))
      )
    );
    if (declared.length !== groups.length) return false;
    p.declared = declared;
    s.declaring = false;
    return true;
  }
  switch (command) {
    case 'FOLD':
      p.folded = true;
      advance(s);
      return true;
    case 'DRAW_CARD': {
      const source = payload?.source;
      if ((source !== 'stock' && source !== 'discard') || !allowed.drawable_sources.includes(source)) return false;
      if (source === 'stock' && !s.stock.length) replenish(s);
      const card = s[source].pop();
      if (!card) return false;
      p.hand.push(card);
      if (source === 'discard' && p.route === 'dublee') p.mustFinish = true;
      move('CARD_DRAWN', source === 'stock' && s.turn !== 0 ? null : card, source);
      return true;
    }
    case 'SHOW_DUBLEES':
    case 'SHOW_INITIAL_MELDS': {
      if (!allowed.kinds.includes(command.toLowerCase())) return false;
      const dublee = command === 'SHOW_DUBLEES';
      const groups = dublee ? payload?.pairs : payload?.melds;
      if (!Array.isArray(groups) || !groups.every((g) => Array.isArray(g?.card_ids))) return false;
      const key = (items: MarriageMeld[]) =>
        items
          .map((g) => g.meld_type + ':' + [...g.card_ids].sort().join(','))
          .sort()
          .join('|');
      const choices =
        s.turn === 0
          ? maalOptions(p.hand, s.seats.length >= 4).flatMap((o) => o.variants)
          : maalChoices(p.hand, s.seats.length >= 4);
      const option = choices.find((c) => (c.route === 'dublee') === dublee && key(c.groups) === key(groups));
      if (!option) return false;
      if (!s.tiplu) {
        if (!s.stock.some((c) => c.rank)) replenish(s);
        let index = s.stock.length - 1;
        while (index >= 0 && !s.stock[index].rank) index--;
        if (index < 0) return false;
        s.tiplu = s.stock.splice(index, 1)[0];
      }
      p.shown = option.groups;
      p.route = option.route;
      p.seen = p.first;
      return true;
    }
    case 'DISCARD_CARD': {
      const id = payload?.card_id;
      if (!id || !allowed.discardable_card_ids.includes(id)) return false;
      const card = p.hand.splice(
        p.hand.findIndex((c) => c.card_id === id),
        1
      )[0];
      s.discard.push(card);
      p.first = false;
      p.seen = !!p.shown.length;
      move('CARD_DISCARDED', card, null);
      advance(s);
      return true;
    }
    case 'FINISH': {
      const choices = marriageWinChoices(p.hand, p.shown, maal(s, p), p.route, protectedIds(p), s.seats.length);
      const winner = choices.find(
        (c) =>
          c.discard_card_id === payload?.discard_card_id &&
          JSON.stringify(c.winning_pair ?? c.pairs ?? c.melds) ===
            JSON.stringify(payload?.winning_pair ?? payload?.pairs ?? payload?.melds)
      );
      if (!winner) return false;
      if (winner.discard_card_id) {
        const index = p.hand.findIndex((c) => c.card_id === winner.discard_card_id);
        const [card] = p.hand.splice(index, 1);
        s.discard.push(card);
        move('CARD_DISCARDED', card, null);
      }
      p.route = winner.pairs || winner.winning_pair ? 'dublee' : 'normal';
      if (winner.pairs) p.shown = winner.pairs.slice(0, 7);
      s.winning = winner.melds;
      s.winners = [s.turn];
      return true;
    }
    default:
      return false;
  }
}

function usefulness(card: Card, hand: Card[], seen: SeenMaal | null) {
  if (card.card_type === 'man' || (seen && isMarriageWild(card, seen))) return 100;
  let score = 0;
  for (const other of hand) {
    if (other.card_id === card.card_id || !other.rank) continue;
    const gap = Math.abs(card.rank! - other.rank);
    if (sameFace(card, other)) score += seen ? 1 : 3;
    else if (other.suit === card.suit) score += gap === 1 || gap === 12 ? 4 : gap === 2 || gap === 11 ? 2 : 0;
    else if (seen && !gap) score += 3;
  }
  return score;
}

export function marriageBot(s: Marriage): Action {
  const p = s.seats[s.turn],
    seen = maal(s, p),
    free = freeCards(p);
  if (s.declaring) return { command: 'DECLARE_TUNNELAS', payload: { melds: tunnelas(p.hand) } };
  const easy = s.difficulty === 'easy',
    hard = s.difficulty === 'hard';
  if (p.hand.length === 21) {
    const top = s.discard.at(-1)!;
    const canTake = actions(s).drawable_sources.includes('discard');
    const completes = hard && !p.shown.length && maalChoices([...p.hand, top], s.seats.length >= 4).length > 0;
    const take =
      canTake &&
      (p.route === 'dublee' || completes || (!easy && usefulness(top, free, seen) >= 6 && Math.random() < 0.85));
    return { command: 'DRAW_CARD', payload: { source: take ? 'discard' : 'stock' } };
  }
  if (!seen) {
    const win = marriageWinChoices(p.hand, p.shown, null, p.route, protectedIds(p), s.seats.length)[0];
    if (win) return { command: 'FINISH', payload: win };
  }
  if (!p.shown.length) {
    const option = maalChoices(p.hand, s.seats.length >= 4)[0];
    if (option)
      return option.route === 'dublee'
        ? { command: 'SHOW_DUBLEES', payload: { pairs: option.groups } }
        : { command: 'SHOW_INITIAL_MELDS', payload: { melds: option.groups } };
  }
  let pool = free;
  if (seen) {
    const plan = p.route === 'normal' ? normalFinishProgress(p.hand, p.shown, seen) : null;
    if (!plan || plan.ready) {
      const win = marriageWinChoices(p.hand, p.shown, seen, p.route, protectedIds(p), s.seats.length)[0];
      if (win) return { command: 'FINISH', payload: win };
    }
    if (plan && !easy) {
      const unused = plan.unused.filter((c) => free.some((f) => c.card_id === f.card_id));
      if (unused.length) pool = unused;
    }
  }
  const candidates = shuffle(pool);
  const card =
    easy && Math.random() < 0.4
      ? candidates[0]
      : candidates.reduce((a, b) => (usefulness(a, free, seen) <= usefulness(b, free, seen) ? a : b));
  return { command: 'DISCARD_CARD', payload: { card_id: card.card_id } };
}

export function marriageView(s: Marriage, revision: number): Partial<RoomSnapshot> {
  const me = s.seats[0];
  const scores = marriageResult(s);
  return {
    marriage: {
      public: {
        revision,
        status: scores ? 'finished' : 'in_progress',
        current_player_id: scores ? null : String(s.turn + 1),
        phase: scores ? null : s.seats[s.turn].hand.length === 21 ? 'must_draw' : 'must_discard',
        stock_count: s.stock.length,
        top_discard: s.discard.at(-1) ?? null,
        winner: scores?.winner ?? null,
        ...(scores && {
          scores,
          won_by_fold: !s.winning,
          result_maal: maal(s, { ...me, seen: true }),
          final_hands: s.seats.map((p, i) => ({ player_id: String(i + 1), cards: p.hand })),
        }),
        tunnela_declaration_pending: !!s.declaring,
        maal_selected: !!s.tiplu,
        players: s.seats.map((p, i) => ({
          player_id: String(i + 1),
          hand_count: p.hand.length,
          route: p.route,
          initial_tunnelas: p.declared,
          tunnela_declared: !!p.declared,
          shown_melds: p.shown,
          has_seen_maal: p.seen,
          finished: scores?.winner === String(i + 1),
          folded: p.folded,
        })),
      },
      moves: s.moves,
      private: {
        player_id: '1',
        hand: me.hand,
        maal: maal(s, me),
        actions:
          !scores && s.turn === 0
            ? actions(s)
            : { kinds: [], drawable_sources: [], discardable_card_ids: [], blocked_sources: [] },
      },
    },
  };
}

// Offline equivalent of marriage/scoring_rules.py and marriage/scoring.py.
function scoringRules(c: Marriage['config']): MarriageScoringRules {
  const house = c.scoring === 'house', simple = c.scoring === 'simple';
  const neighbor = house ? [2, 5, 10] : [2, 4, 6];
  return {
    tiplu: house ? [3, 8, 15] : [3, 6, 9],
    jhiplu: neighbor, poplu: neighbor, alter: [1, 2, 3],
    man: c.scoring === 'standard' ? [1, 2, 3] : neighbor,
    marriage: simple ? [0, 0, 0] : house ? [10, 25, 50] : [10, 20, 30],
    initial_tunnela_declaration: c.declarations,
    tunnela_scope: simple ? 'off' : 'shown',
    tunnela_bonus: simple ? 0 : c.tunnelaBonus,
    maal_requires_seen: c.seenOnly,
    seen_payment: 3, unseen_payment: 10, dublee_win_bonus: c.dubleeBonus,
  };
}

type ScoreItem = MarriageScores['players'][number]['items'][number];
function scoreItems(p: Seat, faces: SeenMaal | null, rules: MarriageScoringRules): ScoreItem[] {
  if (rules.maal_requires_seen && !p.seen) return [];
  const items: ScoreItem[] = [];
  const ids = (face: { rank: number; suit: string } | undefined) =>
    p.hand.filter(c => face && c.rank === face.rank && c.suit === face.suit).map(c => c.card_id).sort();
  const groups = [
    { label: 'Tiplu', cards: ids(faces?.tiplu), table: rules.tiplu },
    { label: 'Jhiplu', cards: ids(faces?.jhiplu), table: rules.jhiplu },
    { label: 'Poplu', cards: ids(faces?.poplu), table: rules.poplu },
  ];
  const value = (table: number[], n: number) => n ? table[n - 1] : 0;
  // Each Marriage consumes one physical card of each face. Ties favor fewer groups.
  const points = (n: number) => value(rules.marriage, n) +
    groups.reduce((sum, g) => sum + value(g.table, g.cards.length - n), 0);
  let count = 0;
  for (let n = 1; n <= Math.min(...groups.map(g => g.cards.length)); n++)
    if (points(n) > points(count)) count = n;
  if (count) items.push({
    label: 'Marriage', count, points: value(rules.marriage, count),
    card_ids: groups.flatMap(g => g.cards.slice(0, count)),
  });
  function add(label: string, card_ids: string[], table: number[]) {
    if (card_ids.length) items.push({ label, count: card_ids.length, points: value(table, card_ids.length), card_ids });
  }
  for (const g of groups) add(g.label, g.cards.slice(count), g.table);
  add('Man', p.hand.filter(c => c.card_type === 'man').map(c => c.card_id).sort(), rules.man);
  if (faces && rules.alter) {
    const alt: Record<string, string> = { H: 'D', D: 'H', S: 'C', C: 'S' };
    add('Alter', ids({ rank: faces.tiplu.rank, suit: alt[faces.tiplu.suit] }), rules.alter);
  }
  const triples = (rules.initial_tunnela_declaration ? p.declared ?? [] : p.shown)
    .filter(g => g.meld_type === 'tunnela');
  if (triples.length && rules.tunnela_bonus) items.push({
    label: 'Tunnela bonus', count: triples.length, points: triples.length * rules.tunnela_bonus,
    card_ids: triples.flatMap(g => g.card_ids),
  });
  return items;
}

function marriageResult(s: Marriage): MarriageScores | null {
  const winner = s.winners?.[0];
  if (winner === undefined) return null;
  const rules = scoringRules(s.config);
  const faces = maal(s, { ...s.seats[winner], seen: true });
  const extra = s.winning && s.seats[winner].route === 'dublee' ? rules.dublee_win_bonus : 0;
  const payments = s.seats.map((p, i) => i === winner ? 0 : -(p.seen ? rules.seen_payment : rules.unseen_payment) - extra);
  payments[winner] = -payments.reduce((a, b) => a + b, 0);
  const rows = s.seats.map(p => {
    const items = scoreItems(p, faces, rules);
    return { items, maal_points: items.reduce((sum, item) => sum + item.points, 0) };
  });
  const total_maal = rows.reduce((sum, row) => sum + row.maal_points, 0);
  const players = rows.map((row, i) => {
    const maal_net = row.maal_points * rows.length - total_maal;
    return {
      ...row, player_id: String(i + 1), has_seen_maal: s.seats[i].seen,
      eligible: !rules.maal_requires_seen || s.seats[i].seen,
      maal_net, winner_payment: payments[i], net_points: maal_net + payments[i],
    };
  });
  return { winner: String(winner + 1), rules, total_maal, players };
}

export function marriageScores(s: Marriage) {
  return marriageResult(s)?.players.map(p => p.net_points) ?? [];
}
