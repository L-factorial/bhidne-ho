import { config as defaults } from './config.ts';
import { deal, rank, suit, type Action, type Difficulty, type Round } from './cards.ts';
import type { RoomSnapshot } from '../screens/LiveGameTable';
import type { FlushRules, FlushView } from '../multiplayer/flush';

const rules: FlushRules = {
  boot_amount: 1,
  initial_blind_bet: 1,
  allow_raise: true,
  max_raise: 1,
  blind_to_seen_bet_multiplier: 2,
  minimum_blind_rounds_before_show: 3,
  minimum_bet_rounds_before_side_show: 3,
  maximum_active_players_for_blind_show: 2,
  allow_blind_show: true,
  allow_seen_show: true,
  allow_side_show: false,
  require_minimum_bets_by_everyone: false,
  minimum_bets_before_show: 0,
  show_only_when_two_players_remain: true,
  minimum_players: 2,
  maximum_players: 5,
  show_cost_multiplier: 1,
  allow_multiplayer_blind_show: false,
  minimum_rounds_before_multiplayer_blind_show: 3,
  trial_bonus: 0,
  ace_trial_bonus: 0,
  sequence_ace_policy: 'akq_first_a23_second',
  tie_policy: 'requester_loses',
};
export type Flush = Round & {
  game: 'flush';
  hands: string[][];
  players: FlushView['public']['players'];
  history: NonNullable<FlushView['history']>;
  bets: NonNullable<FlushView['bets']>;
  blind: number;
  raised: boolean;
  doubles?: number;
  pending?: NonNullable<FlushView['public']['pending_side_show']>;
  comparison?: NonNullable<FlushView['private']>['side_show'];
  declined?: boolean;
  requester: number | null;
};
export function flush(difficulty: Difficulty, count: number, config = defaults()): Flush {
  const hands = deal(count, 3);
  return {
    game: 'flush',
    config,
    difficulty,
    turn: 0,
    winners: null,
    hands,
    blind: config.blind,
    raised: false,
    requester: null,
    bets: [],
    history: [],
    players: hands.map((_, i) => ({
      player_id: String(i + 1),
      visibility: 'blind',
      status: 'active',
      blind_bet_count: 0,
      turn_bet_count: 0,
      total_contribution: config.boot,
    })),
  };
}

// High card, pair, color, sequence, pure sequence, trail. A23 ranks just below AKQ.
export function flushStrength(cards: string[]) {
  const [a, b, c] = cards.map(rank).sort((x, y) => y - x);
  const color = cards.every((card) => suit(card) === suit(cards[0]));
  if (a === c) return 50000 + a;
  if (a === b || b === c) return 10000 + b * 16 + (a === b ? c : a);
  const run = a === 14 && b === 3 && c === 2 ? 14 : a - c === 2 ? (a === 14 ? 15 : a) : 0;
  if (run) return (color ? 40000 : 30000) + run;
  return (color ? 20000 : 0) + a * 256 + b * 16 + c;
}

function terms(s: Flush) {
  const p = s.players[s.turn],
    blind = p.visibility === 'blind';
  const active = s.players.filter((p) => p.status === 'active').length;
  const bet = s.blind * (blind ? 1 : 2);
  const { raises, blindShow, sideShow } = s.config;
  let target: number | null = null;
  if (
    sideShow &&
    !s.declined &&
    !s.pending &&
    s.requester === null &&
    active > 2 &&
    !blind &&
    s.players.every((other) => other.status !== 'active' || other.turn_bet_count >= sideShow)
  ) {
    for (let offset = 1; offset < s.players.length; offset++) {
      const j = (s.turn - offset + s.players.length) % s.players.length;
      if (s.players[j].status === 'active' && s.players[j].visibility === 'seen') {
        target = j;
        break;
      }
    }
  }
  return {
    p,
    blind,
    active,
    bet,
    target,
    remaining: raises - (s.doubles ?? Number(s.raised)),
    show: active === 2 && (!blind || (blindShow > 0 && p.blind_bet_count >= blindShow)),
  };
}
export function playFlush(s: Flush, { command, payload }: Action) {
  const { p, blind, bet, show, target, remaining } = terms(s);
  function log(kind: string, amount = 0) {
    const sequence = s.history.length + 1;
    s.history.push({
      sequence,
      revision: sequence + 1,
      round_number: 1,
      kind,
      amount,
      player_id: p.player_id,
      target_player_id: null,
      loser_player_id: null,
      winner_ids: [],
      visibility: blind ? 'blind' : 'seen',
    });
  }
  if (s.pending) {
    const req = Number(s.pending.requester_id) - 1,
      other = Number(s.pending.target_id) - 1;
    if (!s.pending.accepted) {
      if (command !== 'ACCEPT_SIDE_SHOW' && command !== 'DECLINE_SIDE_SHOW') return false;
      s.turn = req;
      if (command === 'DECLINE_SIDE_SHOW') {
        log('SIDE_SHOW_DECLINED');
        delete s.pending;
        s.declined = true;
      } else {
        log('SIDE_SHOW_ACCEPTED');
        s.pending.accepted = true;
      }
      return true;
    }
    if (command !== 'REVEAL_SIDE_SHOW') return false;
    const loser = flushStrength(s.hands[req]) > flushStrength(s.hands[other]) ? other : req;
    p.total_contribution += bet;
    p.turn_bet_count++;
    s.bets.push({ sequence: s.bets.length + 1, player_id: p.player_id, kind: command, amount: bet });
    log('SIDE_SHOW_REVEALED', bet);
    s.players[loser].status = 'folded';
    if (!req || !other)
      s.comparison = {
        opponent_id: String((req || other) + 1),
        opponent_cards: s.hands[req || other],
        won: loser !== 0,
        revision: s.history.length,
      };
    delete s.pending;
  } else if (command === 'REQUEST_SIDE_SHOW' && target !== null) {
    log('SIDE_SHOW_REQUESTED');
    s.pending = { requester_id: p.player_id, target_id: String(target + 1), revision: s.history.length };
    s.turn = target;
    return true;
  } else if (command === 'FOLD') {
    p.status = 'folded';
    log('PLAYER_FOLDED');
  } else if (s.requester !== null) {
    if (command !== 'REVEAL_CARDS') return false;
    s.winners = [flushStrength(s.hands[s.requester]) > flushStrength(s.hands[s.turn]) ? s.requester : s.turn];
    return true;
  } else if (command === 'SEE_CARDS' && blind) {
    p.visibility = 'seen';
    log('CARDS_SEEN');
    return true;
  } else if (command === 'BET' || (command === 'SHOW' && show)) {
    const amount = command === 'SHOW' ? bet : payload?.amount;
    if (amount !== bet) {
      if (remaining <= 0 || amount !== bet * 2) return false;
      s.doubles = (s.doubles ?? Number(s.raised)) + 1;
      s.raised = true;
      s.blind *= 2;
    }
    p.total_contribution += amount;
    p.turn_bet_count++;
    if (blind) p.blind_bet_count++;
    if (command === 'SHOW') s.requester = s.turn;
    log(command === 'SHOW' ? 'SHOW_REQUESTED' : 'BET_PLACED', amount);
    s.bets.push({ sequence: s.bets.length + 1, player_id: p.player_id, kind: command, amount });
  } else return false;
  s.declined = false;
  do {
    s.turn = (s.turn + 1) % s.players.length;
  } while (s.players[s.turn].status === 'folded');
  if (s.players.filter((p) => p.status === 'active').length === 1) s.winners = [s.turn];
  return true;
}
export function flushBot(s: Flush): Action {
  const { p, blind, bet, active, show, target, remaining } = terms(s);
  if (s.pending)
    return {
      command: s.pending.accepted
        ? 'REVEAL_SIDE_SHOW'
        : Math.random() < 0.75
        ? 'ACCEPT_SIDE_SHOW'
        : 'DECLINE_SIDE_SHOW',
    };
  if (target !== null && Math.random() < 0.35) return { command: 'REQUEST_SIDE_SHOW' };
  if (s.requester !== null) return { command: 'REVEAL_CARDS' };
  const easy = s.difficulty === 'easy',
    hard = s.difficulty === 'hard';
  if (blind && (p.turn_bet_count > 0 || Math.random() < 0.6)) return { command: 'SEE_CARDS' };
  // A blind player never consults its cards.
  const value = blind ? 0 : flushStrength(s.hands[s.turn]);
  if (show && (p.turn_bet_count >= 3 || (!blind && value >= 10000) || Math.random() < 0.35))
    return { command: 'SHOW' };
  if (active > 2 && p.turn_bet_count >= 4) return { command: 'FOLD' };
  if (!blind && p.turn_bet_count && (easy ? Math.random() < 0.25 : value < (hard && s.raised ? 3600 : 3000)))
    return { command: 'FOLD' };
  const raise = remaining > 0 && !easy && (value >= 10000 || (hard && Math.random() < 0.08));
  return { command: 'BET', payload: { amount: raise ? bet * 2 : bet } };
}
export function flushView(s: Flush): Partial<RoomSnapshot> {
  const { bet, show, target, remaining } = terms(s);
  const c = s.config;
  const seen = s.players[0].visibility === 'seen';
  const pot = s.players.reduce((sum, p) => sum + p.total_contribution, 0);
  // Practice already shows every hand after the game, including folded seats.
  // During a pending show only the requester has turned over their cards.
  const hand = (i: number) => ({
    player_id: s.players[i].player_id,
    cards: s.hands[i].map(card => ({ rank: rank(card), suit: suit(card) })),
  });
  const winner = s.winners?.[0];
  const settlement = winner === undefined ? null : {
    winner_ids: [s.players[winner].player_id],
    payouts: [{ player_id: s.players[winner].player_id, amount: pot }],
    shown_hands: s.players.map((_, i) => hand(i)),
  };
  const kinds =
    settlement || s.turn !== 0
      ? []
      : s.pending
      ? s.pending.accepted
        ? ['reveal_side_show']
        : ['accept_side_show', 'decline_side_show']
      : s.requester !== null
      ? ['fold', 'reveal_cards']
      : [
          'fold',
          'bet',
          ...(target !== null ? ['request_side_show'] : []),
          ...(!seen ? ['see_cards'] : []),
          ...(show ? ['show'] : []),
        ];
  return {
    flush_settings: {
      rules: {
        ...rules,
        boot_amount: c.boot,
        initial_blind_bet: c.blind,
        max_raise: c.raises,
        allow_raise: c.raises > 0,
        allow_blind_show: c.blindShow > 0,
        minimum_blind_rounds_before_show: c.blindShow,
        allow_side_show: c.sideShow > 0,
        minimum_bet_rounds_before_side_show: c.sideShow,
      },
      locked: true,
      rules_revision: 1,
    },
    flush: {
      history: s.history,
      bets: s.bets,
      public: {
        status: settlement ? 'finished' : 'in_progress',
        round_number: 1,
        round_results: settlement ? [{
          round_number: 1,
          winner_ids: settlement.winner_ids,
          net_changes: s.players.map((p, i) => ({
            player_id: p.player_id, amount: (i === winner ? pot : 0) - p.total_contribution,
          })),
        }] : [],
        next_dealer_id: null,
        current_player_id: settlement ? null : String(s.turn + 1),
        players: s.players,
        current_blind_bet: s.blind,
        current_seen_bet: s.blind * 2,
        pot,
        revealed_hands: !settlement && s.requester !== null ? [hand(s.requester)] : [],
        settlement,
        pending_side_show: s.pending ?? null,
        pending_show:
          settlement || s.requester === null ? null : { requester_id: String(s.requester + 1), target_id: String(s.turn + 1) },
      },
      private: {
        cards: seen ? s.hands[0] : [],
        side_show: settlement ? null : s.comparison ?? null,
        actions: {
          kinds,
          required_bet: bet,
          show_cost: bet,
          raises_remaining: remaining,
          side_show_target_id: target === null ? null : String(target + 1),
          side_show: { allowed: kinds.includes('request_side_show'), reason: null },
          see: { allowed: kinds.includes('see_cards'), reason: null },
          show: { allowed: kinds.includes('show'), reason: null },
        },
      },
    },
  };
}
