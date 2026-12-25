import test from 'node:test';
import assert from 'node:assert/strict';
import { botDelay, start, step, snapshot, restore, record, games, levels } from '../src/practice/session.ts';
import { callBot, legalCards } from '../src/practice/callbreak.ts';
import { flushBot, flushStrength, playFlush, flushView } from '../src/practice/flush.ts';
import { marriageBot, marriageScores } from '../src/practice/marriage.ts';
import { maalOptions } from '../src/multiplayer/maalProgress.ts';

const move = (m, command, payload) => step(m, { command, payload });

test('Call Break must beat when following, trump when void, or discard when unable to overtrump', () => {
  const trick = (...cards) => ({ plays: cards.map((card) => ({ card })) });
  assert.deepEqual(legalCards(['3D', '9D', 'AS'], trick('6D')), ['9D']);
  assert.deepEqual(legalCards(['3D', '9D', 'AS'], trick('6D', '2S')), ['3D', '9D']);
  assert.deepEqual(legalCards(['3H', '5S', 'AS'], trick('6D', '7S')), ['AS']);
  assert.deepEqual(legalCards(['3H', '5S'], trick('6D', '7S')), ['3H', '5S']);
});

test('practice can only submit on the human turn, an invalid move preserves the previous hand', () => {
  const m = start('callbreak', 'normal', 4);
  assert.equal(step(m), m);
  assert.equal(move(m, 'PLACE_BID', { amount: 14 }), m);
  const next = move(m, 'PLACE_BID', { amount: 4 });
  assert.deepEqual(next.round.bids, [4]);
  assert.deepEqual(m.round.bids, []);
  assert.equal(move(next, 'PLACE_BID', { amount: 3 }), next);
  assert.equal(step(next).round.bids.length, 2);
  assert.throws(() => start('callbreak', 'normal', 3));
});

test('Flush compares trail, pure sequence, sequence, color, pair and high card with default Ace policy', () => {
  const examples = [
    '2S 2D 2C',
    'AS KS QS',
    'AC 2C 3C',
    'KH QH JH',
    '2D 3D 4C',
    'AH 8H 6H',
    'AC AD 7D',
    'AS KC 10C',
  ];
  const scores = examples.map((v) => flushStrength(v.split(' ')));
  assert.deepEqual(
    scores,
    [...scores].sort((a, b) => b - a)
  );
  assert.equal(flushStrength(['3D', 'AH', '2D']), flushStrength(['2C', '3S', 'AC']));
});

test('Flush protects unseen cards and settles a two-player show, requester loses ties', () => {
  let m = start('flush', 'normal', 2);
  m.round.hands = [
    ['2D', '3H', '4C'],
    ['2H', '3D', '4H'],
  ];
  assert.deepEqual(snapshot(m, 'You').flush.private.cards, []);
  assert.equal(move(m, 'SHOW'), m);
  m = move(m, 'SEE_CARDS');
  assert.deepEqual(snapshot(m, 'You').flush.private.cards, m.round.hands[0]);
  m = move(m, 'SHOW');
  assert.equal(m.round.players[0].total_contribution, 3);
  const pending = snapshot(m, 'You').flush.public;
  assert.equal(pending.settlement, null);
  assert.deepEqual(pending.revealed_hands.map(hand => hand.player_id), ['1']);
  m = step(m);
  assert.deepEqual(m.round.winners, [1]);
  const result = snapshot(m, 'You');
  assert.equal(result.status, 'finished');
  assert.equal(result.flush.public.pending_show, null);
  assert.equal(result.flush.public.current_player_id, null);
  assert.deepEqual(result.flush.private.actions.kinds, []);
  assert.deepEqual(result.flush.public.settlement.winner_ids, ['2']);
  assert.deepEqual(result.flush.public.settlement.shown_hands[1].cards, [
    { rank: 2, suit: 'H' }, { rank: 3, suit: 'D' }, { rank: 4, suit: 'H' },
  ]);
  assert.deepEqual(result.flush.public.round_results[0].net_changes.map(p => p.amount), [-3, 3]);
  assert.equal(step(m), m);
});

test('Marriage protects shown melds and reveals maal after the qualifying discard', () => {
  let m = start('marriage', 'normal', 2, '', { declarations: false });
  const s = m.round,
    cards = [...s.seats[0].hand, ...s.stock];
  // Arrange a complete set of natural triples with physical IDs from this deal.
  const pool = [...cards, ...s.seats[1].hand, ...s.discard];
  const take = (id) =>
    pool.splice(
      pool.findIndex((c) => c.card_id === id),
      1
    )[0];
  const hand = ['2S', '6D', '9H'].flatMap((face) => [0, 1, 2].map((i) => take('D' + i + ':' + face)));
  s.seats[0].hand = [...hand, ...pool.splice(0, 12)];
  s.seats[0].first = false;
  s.seats[1].hand = pool.splice(0, 21);
  s.discard = [pool.pop()];
  s.stock = pool;
  m = move(m, 'DRAW_CARD', { source: 'stock' });
  const p = m.round.seats[0];
  const option = maalOptions(p.hand, false)
    .flatMap((o) => o.variants)
    .find((o) => o.groups.every((g) => g.meld_type === 'tunnela'));
  const indicator = m.round.stock.findLast(c => c.card_type === 'standard');
  m = move(m, 'SHOW_INITIAL_MELDS', { melds: option.groups });
  assert.equal(m.round.tiplu.card_id, indicator.card_id);
  const mine = snapshot(m, 'You').marriage.private;
  assert.equal(mine.maal, null);
  assert.equal(mine.actions.discardable_card_ids.length, 13);
  assert.equal(move(m, 'DISCARD_CARD', { card_id: option.groups[0].card_ids[0] }), m);
  m = move(m, 'DISCARD_CARD', { card_id: mine.actions.discardable_card_ids[0] });
  assert.ok(snapshot(m, 'You').marriage.private.maal);
  assert.equal(m.round.turn, 1);
  assert.equal(m.round.seats[0].hand.length, 21);
});

test('per-game saves round trip independently and statistics count completed games only', () => {
  let data = restore(null);
  for (const game of games) data = record(data, start(game, 'normal', 4));
  const m = move(start('flush', 'hard', 2), 'FOLD');
  data = record(data, m);
  assert.deepEqual(restore(JSON.stringify(data)), data);
  assert.equal(data.saved.flush, undefined);
  assert.equal(data.saved.marriage.round.seats.length, 4);
  assert.deepEqual(data.stats, { flush: { played: 1, won: 0 } });
});

for (const game of games)
  for (const level of levels) {
    test(game + ' ' + level + ' completes a local round with legal moves and no hidden opponent hands', (t) => {
      let seed = 59;
      t.mock.method(Math, 'random', () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      let m = start(game, level, game === 'callbreak' ? 4 : 2 + levels.indexOf(level));
      const bot = { callbreak: callBot, marriage: marriageBot, flush: flushBot }[game];
      while (!m.round.winners && m.revision < 500) {
        const s = m.round,
          view = snapshot(m, 'Me');
        assert.equal(view.players[0].display_name, 'Me');
        assert.equal(view.practice, true);
        assert.equal(view.room_id, undefined);
        if (game === 'marriage') {
          const all = [...s.stock, ...s.discard, ...s.seats.flatMap((p) => p.hand), ...(s.tiplu ? [s.tiplu] : [])];
          assert.equal(all.length, 159);
          assert.equal(new Set(all.map((c) => c.card_id)).size, 159);
          assert.ok(!view.marriage.public.players.some((p) => 'hand' in p));
          assert.ok(
            view.marriage.moves.every((a) => a.player_id === '1' || a.source !== 'stock' || a.card === null)
          );
        }
        const next = step(m, s.turn ? undefined : bot(s));
        assert.notEqual(next, m);
        m = next;
      }
      assert.ok(m.round.winners?.length);
      if (game === 'callbreak') {
        assert.equal(m.round.completed.length, 5);
        assert.equal(m.round.history.length, 13);
        assert.equal(
          m.round.won.reduce((a, b) => a + b),
          13
        );
        assert.equal(new Set(m.round.history.flatMap((t) => t.plays.map((p) => p.card))).size, 52);
      }
    });
  }

test('a damaged save cannot strand a bot turn or erase another game', () => {
  const data = record(record(restore(null), start('marriage', 'easy', 2)), start('flush', 'hard', 3));
  for (const p of data.saved.flush.round.players) p.status = 'folded';
  const progress = restore(JSON.stringify(data));
  assert.equal(progress.saved.flush, undefined);
  assert.deepEqual(progress.saved.marriage, data.saved.marriage);
});

test('restoring a paused bot turn advances once without resubmitting the human bid', () => {
  const m = move(start('callbreak', 'easy', 4), 'PLACE_BID', { amount: 3 });
  const restored = restore(JSON.stringify(record(restore(null), m))).saved.callbreak;
  assert.deepEqual(restored, m);
  const next = step(restored);
  assert.equal(next.round.turn, 2);
  assert.equal(next.round.bids.length, 2);
  assert.equal(next.round.bids[0], 3);
});

test('new practice games sample 60 names and 30 preset portraits without duplicate seats', (t) => {
  let seed = 712;
  t.mock.method(Math, 'random', () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const names = new Set(),
    avatars = new Set();
  for (let i = 0; i < 240; i++) {
    const match = start('flush', 'normal', 5, 'You');
    assert.equal(match.bots.length, 4);
    assert.equal(new Set(match.bots.map((bot) => bot.name)).size, 4);
    assert.equal(new Set(match.bots.map((bot) => bot.avatar)).size, 4);
    for (const bot of match.bots) {
      assert.match(bot.avatar, /^preset:(male|female)_(0[1-9]|1[0-5])$/);
      names.add(bot.name);
      avatars.add(bot.avatar);
    }
  }
  assert.equal(names.size, 60);
  assert.equal(avatars.size, 30);
});

test('bot assignment avoids the player name even when profile data arrives late', (t) => {
  t.mock.method(Math, 'random', () => 0.999);
  const original = start('marriage', 'easy', 5);
  const player = '  ' + original.bots[0].name.toUpperCase() + ' ';
  const fresh = start('marriage', 'easy', 5, player);
  assert.notEqual(fresh.bots[0].name, original.bots[0].name);
  assert.deepEqual(snapshot(original, player).players, snapshot(fresh, player).players);
  assert.equal(
    new Set(snapshot(original, player).players.map((p) => p.display_name.trim().toLowerCase())).size,
    5
  );
});

test('practice names and portraits survive actions and device storage across all games', () => {
  for (const game of games) {
    const m = start(game, 'normal', 4, 'Ekraj');
    const next =
      game === 'marriage'
        ? move(m, 'DECLARE_TUNNELAS', { melds: [] })
        : game === 'callbreak'
        ? move(m, 'PLACE_BID', { amount: 2 })
        : move(m, 'SEE_CARDS');
    assert.notEqual(next, m);
    const saved = restore(JSON.stringify(record(restore(null), next))).saved[game];
    assert.deepEqual(saved.bots, m.bots);
    assert.deepEqual(snapshot(saved, 'Ekraj').players, snapshot(m, 'Ekraj').players);
  }
});

test('legacy practice saves preserve the original opponents and ignore invalid avatar URLs', () => {
  const m = start('marriage', 'normal', 5);
  for (const bots of [undefined, Array(4).fill({ name: 'Maya', avatar: 'https://invalid.example/image' })]) {
    const restored = restore(JSON.stringify({ saved: { marriage: { ...m, bots } } })).saved.marriage;
    assert.deepEqual(
      restored.bots.map((b) => b.name),
      ['Maya', 'Aakash', 'Tara', 'Milan']
    );
    assert.deepEqual(
      restored.bots.map((b) => b.avatar),
      ['preset:female_03', 'preset:male_08', 'preset:female_11', 'preset:male_05']
    );
    assert.deepEqual(restored.round, m.round);
  }
});

test('configured Call Break redeals weak hands and totals all three deals, including after resume', (t) => {
  let seed = 101;
  t.mock.method(Math, 'random', () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let m = start('callbreak', 'normal', 4, '', {
    deals: 3,
    weak: true,
    noSpades: true,
    overtrick: 0,
    speed: 'fast',
  });
  const totals = [0, 0, 0, 0];
  for (let i = 1; i <= 3; i++) {
    assert.equal(snapshot(m, 'Me').deal.deal_number, i);
    for (const hand of m.round.hands) {
      assert.ok(hand.some((c) => c.endsWith('S')));
      assert.ok(hand.some((c) => /^[QKA]/.test(c)));
    }
    for (let j = 0; j < 56; j++) m = step(m, m.round.turn ? undefined : callBot(m.round));
    const deal = m.round.completed[i - 1];
    for (const p of deal.players) totals[p.player_id - 1] += p.bid * (p.tricks_won >= p.bid ? 10 : -10);
    assert.deepEqual(m.round.scores, totals);
    if (i < 3) {
      assert.equal(m.round.winners, null);
      m = restore(JSON.stringify({ saved: { callbreak: m } })).saved.callbreak;
      assert.equal(m.round.config.speed, 'fast');
    }
  }
  assert.ok(m.round.winners.length);
});

test('Flush applies boot, blind, doubles, blind show and side-show restrictions', () => {
  const s = start('flush', 'normal', 3, '', { boot: 5, blind: 2, raises: 0, blindShow: 0, sideShow: 1 }).round;
  const act = (command, amount) => playFlush(s, { command, payload: { amount } });
  assert.equal(flushView(s).flush.public.pot, 15);
  assert.equal(act('BET', 4), false);
  for (let i = 0; i < 3; i++) {
    assert.ok(act('SEE_CARDS'));
    assert.equal(act('REQUEST_SIDE_SHOW'), false);
    assert.ok(act('BET', 4));
  }
  assert.ok(act('REQUEST_SIDE_SHOW'));
  assert.equal(s.turn, 2);
  assert.ok(act('DECLINE_SIDE_SHOW'));
  assert.equal(s.turn, 0);
  assert.equal(act('REQUEST_SIDE_SHOW'), false);
  assert.ok(act('BET', 4));
  assert.ok(act('REQUEST_SIDE_SHOW'));
  assert.equal(s.turn, 0);
  assert.ok(act('ACCEPT_SIDE_SHOW'));
  assert.ok(act('REVEAL_SIDE_SHOW'));
  const view = flushView(s).flush;
  assert.deepEqual(view.private.side_show.opponent_cards, s.hands[1]);
  assert.equal(view.public.pot, 35);
  assert.equal(view.public.players.filter((p) => p.status === 'active').length, 2);
  const blind = start('flush', 'easy', 2, '', { blindShow: 0 }).round;
  blind.players[0].blind_bet_count = 4;
  assert.equal(playFlush(blind, { command: 'SHOW' }), false);
});

test('Marriage opening declaration protects cards and scoring uses disjoint Maal groups', () => {
  let m = start('marriage', 'normal', 2, '', { declarations: true, tunnelaBonus: 10 });
  const card = (rank, i = 0) => ({
    rank,
    suit: 'S',
    deck_index: i,
    card_type: 'standard',
    card_id: 'D' + i + ':' + rank + 'S',
  });
  const triple = [0, 1, 2].map((i) => card(5, i));
  m.round.seats[0].hand.splice(0, 3, ...triple);
  m.round.seats[0].hand = m.round.seats[0].hand.map((c, i) => (i < 3 ? c : card(9, i)));
  assert.equal(step(m, { command: 'DRAW_CARD', payload: { source: 'stock' } }), m);
  const melds = [{ meld_type: 'tunnela', card_ids: triple.map((c) => c.card_id) }];
  m = step(m, { command: 'DECLARE_TUNNELAS', payload: { melds } });
  assert.equal(m.round.declaring, false);
  m = step(m, { command: 'DRAW_CARD', payload: { source: 'stock' } });
  assert.equal(step(m, { command: 'DISCARD_CARD', payload: { card_id: triple[0].card_id } }), m);
  const s = m.round;
  s.tiplu = card(11, 1);
  s.winners = [0];
  s.seats[0].hand = [...triple, card(10), card(11), card(12)];
  s.seats[0].seen = true;
  s.seats[1].hand = [card(10, 1)];
  s.seats[1].declared = [];
  assert.deepEqual(marriageScores(s), [30, -30]);
  s.config.seenOnly = false;
  s.config.scoring = 'simple';
  assert.deepEqual(marriageScores(s), [15, -15]);
});

test('Call Break defaults to five deals and preserves the chosen length on resume', () => {
  assert.equal(start('callbreak', 'normal', 4).round.config.deals, 5);
  for (const deals of [1, 3, 5]) {
    const match = start('callbreak', 'normal', 4, '', { deals });
    const resumed = restore(JSON.stringify({ saved: { callbreak: match } })).saved.callbreak;
    assert.equal(resumed.round.config.deals, deals);
  }
});

test('older practice saves receive the original defaults', () => {
  const m = start('callbreak', 'normal', 4);
  delete m.round.config;
  const saved = restore(JSON.stringify({ saved: { callbreak: m } })).saved.callbreak;
  assert.equal(saved.round.config.deals, 1);
  assert.equal(saved.round.config.speed, 'normal');
});

test('practice always gives the human a distinct portrait and honors late profile data', () => {
  for (const game of games) {
    const m = start(game, 'normal', 4);
    const resumed = restore(JSON.stringify(record(restore(null), m))).saved[game];
    const guest = snapshot(m, 'You').players;
    assert.match(guest[0].avatar_url, /^preset:/);
    assert.equal(new Set(guest.map((p) => p.avatar_url)).size, 4);
    assert.deepEqual(snapshot(resumed, 'You').players, guest);
    const profile = m.bots[0].avatar;
    const signedIn = snapshot(resumed, 'Ekraj', profile).players;
    assert.equal(signedIn[0].avatar_url, profile);
    assert.equal(new Set(signedIn.map((p) => p.avatar_url)).size, 4);
    assert.deepEqual(resumed.bots, m.bots);
  }
});

test('normal practice waits 4–8 seconds per bot turn, including trick collection', (t) => {
  let sample = 0;
  t.mock.method(Math, 'random', () => sample);
  for (const game of games) {
    const s = start(game, 'normal', 4).round;
    s.turn = 1;
    if (game === 'callbreak') s.history.push({ complete: true });
    sample = 0;
    assert.equal(botDelay(s), 4000);
    sample = 0.5;
    assert.equal(botDelay(s), 6000);
    sample = 0.99999;
    assert.ok(botDelay(s) > 7999 && botDelay(s) < 8000);
    s.config.speed = 'slow';
    assert.ok(botDelay(s) >= 8000);
    s.config.speed = 'fast';
    assert.ok(botDelay(s) < 4000);
    s.config.speed = 'normal';
    if (game === 'callbreak') continue;
    if (game === 'marriage') s.seats[1].hand.push(s.stock.pop());
    else assert.ok(playFlush(s, { command: 'SEE_CARDS' }));
    assert.ok(botDelay(s) < 1500);
  }
});

test('standard Marriage settles declared Maal and 3/10 payments in practice', () => {
  const s = start('marriage', 'normal', 4).round;
  const card = (rank, deck = 0, suit = 'H') => ({
    rank, suit, card_type: 'standard', card_id: `D${deck}:${rank}${suit}`,
  });
  s.tiplu = card(8, 2);
  s.winners = [0];
  const hands = [
    [card(7), card(8), card(9)],
    [card(8, 1), card(7, 1)],
    [card(9, 1), card(8, 0, 'D')],
    [card(7, 2), {card_type: 'man', card_id: 'MAN:0'}],
  ];
  s.seats.forEach((seat, i) => {
    seat.hand = hands[i];
    seat.seen = i !== 3;
  });
  assert.deepEqual(marriageScores(s), [38, -1, -9, -28]);
  s.seats[0].hand.push(...hands[1], card(9, 2), {card_type: 'man', card_id: 'MAN:1'});
  s.seats[1].hand = [];
  assert.deepEqual(marriageScores(s), [76, -27, -15, -34]);
});

test('bot can finish with eight unseen Dublees and excludes the final discard from scoring', () => {
  const m = start('marriage', 'normal', 4, '', { scoring: 'house', declarations: false });
  const s = m.round;
  const pool = [...s.stock, ...s.discard, ...s.seats.flatMap(p => p.hand)];
  const take = id => pool.splice(pool.findIndex(c => c.card_id === id), 1)[0];
  s.turn = 1;
  s.seats[1].hand = [
    ...['2H', '4H', '6H', '8H', '10H', 'QH', 'AH', '3D'].flatMap(face => [take('D0:' + face), take('D1:' + face)]),
    ...['2S', '4S', '6S', '8S', '10S', 'QS'].map(face => take('D0:' + face)),
  ];
  for (const i of [0, 2, 3]) s.seats[i].hand = pool.splice(0, 21);
  s.discard = [pool.pop()];
  s.stock = pool;
  const finished = step(m);
  const result = snapshot(finished, 'Me').marriage.public;
  assert.equal(result.winner, '2');
  assert.equal(result.players[1].shown_melds.length, 7);
  assert.equal(result.final_hands[1].cards.length, 21);
  assert.ok(!result.final_hands[1].cards.some(c => c.card_id === result.top_discard.card_id));
  assert.deepEqual(result.scores.players.map(p => p.net_points), [-15, 45, -15, -15]);
});
