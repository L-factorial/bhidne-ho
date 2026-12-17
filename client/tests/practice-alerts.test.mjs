import test from 'node:test';
import assert from 'node:assert/strict';
import { PracticeAlerts } from '../src/practice/alerts.ts';

const chat = { kind: 'chat', from: 'Maya', id: 'chat:1' };
const friend = { kind: 'friend', from: 'Art', id: 'request:2' };
const invite = { kind: 'invite', name: 'Game', id: 'table:4', target: { roomId: 'family', matchId: 'm' } };
const offer = { status: 'offered', game: 'marriage', offer_id: 'new' };

test('existing inbox is silent, social updates coalesce and withdrawn invites disappear', () => {
  const feed = new PracticeAlerts();
  const stop = feed.subscribe(() => {});
  feed.inbox([chat]);
  assert.equal(feed.current(), null);
  feed.inbox([chat, friend]);
  assert.equal(feed.current(), friend);
  feed.inbox([chat, friend, invite]);
  assert.equal(feed.current(), invite);
  feed.inbox([friend]);
  assert.equal(feed.current(), friend);
  stop();
  assert.equal(feed.current(), null);
});

test('dismissal survives repeat polls, and a different offer or match start is shown', () => {
  const feed = new PracticeAlerts();
  feed.inbox([]);
  feed.subscribe(() => {});
  feed.inbox([invite]);
  feed.publicState(offer, 2000);
  assert.equal(feed.current().expires, 2000);
  feed.dismiss(feed.current().id);
  feed.publicState(offer, 2200);
  assert.equal(feed.current(), invite);
  feed.dismiss(invite.id);
  feed.inbox([invite]);
  assert.equal(feed.current(), null);
  feed.publicState({ ...offer, offer_id: 'next' }, 3000);
  assert.equal(feed.current().kind, 'offer');
  feed.publicState({ status: 'confirmed' }, 3000);
  assert.equal(feed.current(), null);
  feed.publicState({ status: 'playing', match_id: 'match', snapshot: { game_type: 'marriage' } }, 0);
  assert.equal(feed.current().kind, 'started');
  feed.publicState({ status: 'finished' }, 0);
  assert.equal(feed.current(), null);
});

test('no social backlog carries over from the lobby into a new practice session', () => {
  const feed = new PracticeAlerts();
  feed.inbox([]);
  feed.inbox([invite, friend]);
  feed.subscribe(() => {});
  feed.inbox([invite, friend]);
  assert.equal(feed.current(), null);
  feed.inbox([chat, invite, friend]);
  assert.equal(feed.current(), chat);
});
