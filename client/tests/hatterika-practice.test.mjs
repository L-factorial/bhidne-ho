import test from 'node:test';
import assert from 'node:assert/strict';
import { botSchedule, lobby, lockBot, practiceMove, practiceView, restorePractice } from '../src/practice/hatterika.ts';

function playRound(state, card) {
  const ready = botSchedule(state.table).reduce((s, { seat }) => lockBot(s, seat), state);
  return practiceMove(ready, 'bid', card);
}

test('Bots lock separately and a saved early human bid waits for the last bot', () => {
  let state = practiceMove(lobby(5), 'start');
  const order = botSchedule(state.table);
  assert.deepEqual(order.map(({ seat }) => seat).sort(), [1, 2, 3, 4]);
  assert.ok(state.table.players.every((p) => !p.locked));
  for (const [i, step] of order.entries()) {
    const gap = step.delay - (order[i - 1]?.delay ?? 0);
    assert.ok(i === 0 ? gap >= 800 && gap <= 1250 : gap >= 350 && gap <= 800);
  }
  const original = state.bots.map((hand) => hand[0]);
  state = practiceMove(state, 'bid', 15);
  assert.equal(practiceMove(state, 'bid', 1), state);
  for (const [i, { seat }] of order.entries()) {
    assert.equal(state.table.bid, 15);
    assert.equal(state.table.players.filter((p) => p.locked).length, i + 1);
    assert.equal(state.table.rounds.length, 0);
    assert.equal(state.table.hand.length, 15);
    assert.equal(botSchedule(state.table).length, 4 - i);
    state = lockBot(JSON.parse(JSON.stringify(state)), seat);
    if (i < 3) assert.equal(lockBot(state, seat), state);
  }
  assert.deepEqual(Object.values(state.table.rounds[0].bids), [15, ...original]);
  assert.equal(state.table.bid, null);
  assert.ok(state.table.players.every((p) => !p.locked));
});

test('Offline Hatterika spends all bids and supports a saved game and rematch', () => {
  for (let n = 2; n <= 5; n++) {
    let state = practiceMove(lobby(n), 'start');
    const bids = [...state.table.hand];
    assert.deepEqual(
      [...state.deck].sort((a, b) => a - b),
      [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    for (const card of bids) {
      state = playRound(JSON.parse(JSON.stringify(state)), card);
      assert.equal(practiceMove(state, 'bid', card), state);
    }
    assert.equal(state.table.finished, true);
    for (const p of state.table.players) {
      assert.deepEqual(
        state.table.rounds.map((r) => r.bids[p.id]).sort((a, b) => a - b),
        bids
      );
      assert.equal(p.total, p.points);
    }
    const next = practiceMove(state, 'start');
    assert.notEqual(next.table.match, state.table.match);
    assert.equal(next.table.players[0].total, state.table.players[0].points);
  }
});

test('Practice clashes cancel all duplicates for either sign', () => {
  for (const value of [-3, 7]) {
    const state = practiceMove(lobby(5), 'start');
    state.deck[0] = value;
    state.bots = [[4], [4], [2], [9]];
    const { table } = playRound(state, 4);
    assert.equal(table.rounds[0].recipient, value > 0 ? '4' : '3');
  }
});

test('Practice carries all clashes, combines signs and drops the last unresolved prize', () => {
  let state = practiceMove(lobby(2), 'start');
  state.bots[0] = [...state.table.hand];
  for (let i = 1; i <= 15; i++) state = playRound(state, i);
  assert.equal(state.table.rounds.at(-1).value, 40);
  assert.equal(state.table.carry, 0);
  assert.ok(state.table.players.every((p) => p.winner && p.points === 0));
});

test('Hatterika uses the shared practice roster across seat changes, saves and rematches', () => {
  const view = state => practiceView(state, 'Me').players.slice(1).map(({ name, avatar }) => ({ name, avatar }));
  let state = lobby(5);
  const seats = view(state);
  assert.equal(new Set(seats.map(p => p.name)).size, 4);
  assert.deepEqual(seats, state.roster);
  state = practiceMove(state, 'remove_bot');
  assert.deepEqual(view(state), seats.slice(0, 3));
  state = practiceMove(practiceMove(state, 'bot'), 'start');
  for (const card of state.table.hand) state = playRound(state, card);
  const saved = restorePractice(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(view(saved), seats);
  assert.deepEqual(view(practiceMove(saved, 'start')), seats);
  const profile = practiceView(saved, ' ' + seats[0].name.toUpperCase(), seats[1].avatar);
  assert.notEqual(profile.players[1].name, seats[0].name);
  assert.equal(new Set(profile.players.map(p => p.avatar)).size, 5);
});

test('older Hatterika saves get the shared fallback names without changing pending bids', () => {
  const state = practiceMove(practiceMove(lobby(), 'start'), 'bid', 7);
  delete state.roster;
  const restored = restorePractice(state);
  assert.deepEqual(practiceView(restored, 'Me').players.map(p => p.name), ['Me', 'Maya', 'Aakash', 'Tara']);
  assert.deepEqual(restored.table, state.table);
  assert.deepEqual(restored.bots, state.bots);
});
