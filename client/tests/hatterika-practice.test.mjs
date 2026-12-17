import test from 'node:test';
import assert from 'node:assert/strict';
import { lobby, practiceMove } from '../src/practice/hatterika.ts';

test('Offline Hatterika spends all bids and supports a saved game and rematch', () => {
  for (let n = 2; n <= 5; n++) {
    let state = practiceMove(lobby(n), 'start');
    const bids = [...state.table.hand];
    assert.deepEqual(
      [...state.deck].sort((a, b) => a - b),
      [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );
    for (const card of bids) {
      state = practiceMove(JSON.parse(JSON.stringify(state)), 'bid', card);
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
    const { table } = practiceMove(state, 'bid', 4);
    assert.equal(table.rounds[0].recipient, value > 0 ? '4' : '3');
  }
});

test('Practice carries all clashes, combines signs and drops the last unresolved prize', () => {
  let state = practiceMove(lobby(2), 'start');
  state.bots[0] = [...state.table.hand];
  for (let i = 1; i <= 15; i++) state = practiceMove(state, 'bid', i);
  assert.equal(state.table.rounds.at(-1).value, 40);
  assert.equal(state.table.carry, 0);
  assert.ok(state.table.players.every((p) => p.winner && p.points === 0));
});
