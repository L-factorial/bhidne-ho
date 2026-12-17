import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelledBids, roundTiming } from '../src/hatterika/roundTiming.ts';

for (const [scenario, card, value, bids, expected] of [
  ['highest tie', 10, 10, [15, 15, 3, 2], true],
  ['lower tie', 10, 10, [15, 12, 3, 3], false],
  ['lowest tie', -5, -5, [1, 1, 12, 14], true],
  ['higher tie', -5, -5, [1, 4, 15, 15], false],
  ['all bids cancel', 8, 8, [15, 15, 10, 10], true],
  ['carry changes sign', 1, -2, [1, 1, 9], true],
  ['zero with a unique bid', -2, 0, [1, 1, 9], false],
  ['zero with all bids cancelled', -2, 0, [3, 3], true],
  ['three-way tie at the top', 6, 6, [5, 15, 15, 15], true],
  ['no tie', 4, 4, [1, 8], false],
]) {
  test('Hatterika callout timing for ' + scenario, () => {
    const timing = roundTiming({ card, value, bids: { ...bids } });
    assert.equal(timing.callout, expected);
    assert.equal(timing.decide, expected ? 4350 : 2350);
    assert.equal(timing.end, expected ? 7200 : 5200);
  });
}

test('Non-leading duplicates are still crossed out', () => {
  assert.deepEqual(cancelledBids({ bids: { a: 15, b: 3, c: 3 } }), new Set([3]));
});
