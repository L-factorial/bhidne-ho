import test from 'node:test';
import assert from 'node:assert/strict';
import { flushReview } from '../src/multiplayer/flushReview.ts';

const round = {round_number: 1, winner_ids: ['2'], net_changes: []};
const next = {
  public: {round_number: 2, settlement: null, round_results: [round]},
  previous_shown_hands: [{player_id: '2', cards: ['10H', 'JS', 'AC']}],
};

test('a new deal retains the social result and recovers a missed showdown only for existing viewers', () => {
  const settlement = {winner_ids: ['2'], shown_hands: [{player_id: '2', cards: [
    {rank: 10, suit: 'H'}, {rank: 11, suit: 'S'}, {rank: 14, suit: 'C'},
  ]}]};
  const review = flushReview({public: {round_number: 1, settlement}}, 1);
  assert.equal(flushReview(next, 1, review), review);
  assert.deepEqual(flushReview(next, 1), {round: 1, winners: ['2'], hands: review.hands});
  assert.equal(flushReview(next, 2), undefined);
});

test('folds do not expose private cards or an earlier show', () => {
  const view = {...next, previous_shown_hands: [], private: {cards: ['2H','3S','4C']}};
  assert.deepEqual(flushReview(view, 1).hands, []);
});
