import { config, type Config } from './config.ts';
import { assignBots, botName, restoreBots, seatPortraits, type Bot } from './bots.ts';
import type { RoomSnapshot } from '../screens/LiveGameTable';
import type { Action, Game, Difficulty } from './cards.ts';
import { callBreak, callBot, callView, playCallBreak, type CallBreak } from './callbreak.ts';
import { flush, flushBot, flushView, playFlush, type Flush } from './flush.ts';
import { marriage, marriageBot, marriageView, playMarriage, type Marriage } from './marriage.ts';

export type Match = { id: string; bots: Bot[]; revision: number; round: CallBreak | Marriage | Flush };
type Stats = { played: number; won: number };
export type Progress = { saved: Partial<Record<Game, Match>>; stats: Partial<Record<Game, Stats>> };
export const games: Game[] = ['marriage', 'callbreak', 'flush'];
export const levels: Difficulty[] = ['easy', 'normal', 'hard'];
export const countFor = (m: Match) => (m.round.game === 'marriage' ? m.round.seats.length : m.round.hands.length);

export function start(
  game: Game,
  difficulty: Difficulty,
  count: number,
  player = '',
  settings?: Partial<Config>
): Match {
  if (!Number.isInteger(count) || count < 2 || count > 5 || (game === 'callbreak' && count !== 4))
    throw Error('Invalid player count');
  return {
    id: 'practice-' + Date.now(),
    revision: 1,
    bots: assignBots(count - 1, player),
    round:
      game === 'callbreak'
        ? callBreak(difficulty, config(settings))
        : game === 'flush'
        ? flush(difficulty, count, config(settings))
        : marriage(difficulty, count, config(settings)),
  };
}

export function step(match: Match, action?: Action): Match {
  if (match.round.winners || !!action !== (match.round.turn === 0)) return match;
  // Never mutate an earlier render or an in-flight save.
  const s: Match['round'] = JSON.parse(JSON.stringify(match.round));
  const revision = match.revision + 1;
  const ok =
    s.game === 'callbreak'
      ? playCallBreak(s, action ?? callBot(s))
      : s.game === 'marriage'
      ? playMarriage(s, action ?? marriageBot(s), revision)
      : playFlush(s, action ?? flushBot(s));
  return ok ? { ...match, revision, round: s } : match;
}

export function botDelay(s: Match['round']) {
  // Follow-up actions in one turn (draw, show, discard or see, bet)
  // should not each incur another full thinking pause.
  const continuing =
    s.game === 'marriage'
      ? s.seats[s.turn].hand.length === 22
      : s.game === 'flush' &&
        s.history.at(-1)?.kind === 'CARDS_SEEN' &&
        s.history.at(-1)?.player_id === String(s.turn + 1);
  const speed = s.config.speed;
  if (continuing && speed !== 'fast') return 800 + Math.random() * 550;
  if (speed === 'fast') {
    if (s.game === 'callbreak' && s.history.length && !s.trick.plays.length) return 2400;
    return 320 + Math.random() * 220;
  }
  return (speed === 'slow' ? 8000 : 4000) + Math.random() * 4000;
}

export function snapshot(m: Match, name: string, profile?: string | null): RoomSnapshot {
  const avatars = seatPortraits(m.bots, profile);
  const s = m.round,
    capacity = countFor(m);
  return {
    practice: true,
    game_type: s.game,
    match_id: m.id,
    status: s.game !== 'callbreak' && s.winners ? 'finished' : 'playing',
    capacity,
    your_player_id: 1,
    players: Array.from({ length: capacity }, (_, i) => ({
      player_id: i + 1,
      user_id: 'local-' + i,
      display_name: i ? botName(m.bots[i - 1], name) : name,
      avatar_url: avatars[i],
      connected: true,
    })),
    ...(s.game === 'callbreak'
      ? callView(s, m.revision)
      : s.game === 'marriage'
      ? marriageView(s, m.revision)
      : flushView(s)),
  };
}

export function record(progress: Progress, match: Match): Progress {
  const { game, winners } = match.round;
  const saved = { ...progress.saved },
    stats = { ...progress.stats };
  if (winners) {
    delete saved[game];
    const last = stats[game] ?? { played: 0, won: 0 };
    stats[game] = { played: last.played + 1, won: last.won + Number(winners.includes(0)) };
  } else saved[game] = match;
  return { saved, stats };
}

export function restore(raw: string | null): Progress {
  const result: Progress = { saved: {}, stats: {} };
  if (!raw) return result;
  const data: Progress = JSON.parse(raw);
  for (const game of games) {
    const stats = data?.stats?.[game];
    if (
      stats &&
      Number.isSafeInteger(stats.played) &&
      Number.isSafeInteger(stats.won) &&
      stats.won >= 0 &&
      stats.played >= stats.won
    )
      result.stats[game] = stats;
    const m = data?.saved?.[game];
    if (
      !m ||
      typeof m.id !== 'string' ||
      !m.id.startsWith('practice-') ||
      m.round?.game !== game ||
      m.round.winners !== null ||
      !Number.isSafeInteger(m.revision) ||
      !levels.includes(m.round.difficulty)
    )
      continue;
    const s = m.round;
    if (s.game === 'marriage') {
      if (
        !Array.isArray(s.seats) ||
        !Array.isArray(s.stock) ||
        !Array.isArray(s.discard) ||
        !Array.isArray(s.moves) ||
        !s.seats.every(
          (p) => Array.isArray(p.hand) && [21, 22].includes(p.hand.length) && Array.isArray(p.shown)
        ) ||
        s.seats.filter((p) => !p.folded).length < 2 ||
        s.seats[s.turn]?.folded
      )
        continue;
    } else {
      if (
        !Array.isArray(s.hands) ||
        !s.hands.every((h) => Array.isArray(h) && h.every((c) => typeof c === 'string'))
      )
        continue;
      if (
        s.game === 'flush' &&
        (!Array.isArray(s.players) ||
          !Array.isArray(s.history) ||
          !Array.isArray(s.bets) ||
          s.players.length !== s.hands.length ||
          s.players.filter((p) => p.status === 'active').length < 2 ||
          s.players[s.turn]?.status !== 'active')
      )
        continue;
      if (
        s.game === 'callbreak' &&
        (!Array.isArray(s.trick?.plays) ||
          !Array.isArray(s.history) ||
          !Array.isArray(s.bids) ||
          !Array.isArray(s.won) ||
          !s.hands[s.turn]?.length)
      )
        continue;
    }
    const count = countFor(m);
    if (
      count < 2 ||
      count > 5 ||
      (game === 'callbreak' && count !== 4) ||
      !Number.isInteger(m.round.turn) ||
      m.round.turn < 0 ||
      m.round.turn >= count
    )
      continue;
    // Call Break saves from before configurable match lengths lasted one deal.
    s.config = config(s.config ?? (game === 'callbreak' ? { deals: 1 } : undefined));
    m.bots = restoreBots(m.bots, count - 1);
    snapshot(m, '');
    result.saved[game] = m;
  }
  return result;
}
