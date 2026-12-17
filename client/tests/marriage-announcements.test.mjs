import test from 'node:test';
import assert from 'node:assert/strict';
import { marriageAnnouncements } from '../src/multiplayer/marriageAnnouncements.ts';
const meld = { meld_type: 'dublee', card_ids: ['D0:2H', 'D1:2H'] };
const player = { player_id: '1', route: 'dublee', has_seen_maal: true, shown_melds: [meld], finished: false };
const pub = { status: 'in_progress', revision: 1, players: [player], winner: null };
test('qualification uses shown groups only, and stays stable across polling revisions', () => {
  const events = marriageAnnouncements(pub);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'qualification');
  assert.deepEqual(events[0].groups, [meld]);
  assert.equal(marriageAnnouncements({ ...pub, revision: 200 })[0].id, events[0].id);
  const pending = marriageAnnouncements({ ...pub, players: [{ ...player, has_seen_maal: false }] });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].seenMaal, false);
  assert.equal(pending[0].id, events[0].id);
  assert.equal(events[0].seenMaal, true);
});
test('eighth-pair victory displays only the public pair and seven shown groups', () => {
  const pair = ['D0:3H', 'D1:3H'];
  const events = marriageAnnouncements({ ...pub, status: 'finished', winner: '1', winning_pair: pair, players: [{ ...player, finished: true }] });
  const win = events.at(-1);
  assert.equal(win.kind, 'win'); assert.equal(win.dublee, true);
  assert.deepEqual(win.winningPair, pair); assert.deepEqual(win.groups, [meld]);
  assert.equal(events.length, 2);
});
test('normal victory preserves the full winning groups and final discard', () => {
  const normal_finish = { melds: [{ meld_type: 'set', card_ids: ['D0:5H', 'D0:5S', 'D0:5D'] }], discard_card_id: 'D0:KH' };
  const win = marriageAnnouncements({ ...pub, status: 'finished', winner: '1', normal_finish, players: [{ ...player, route: 'normal', finished: true }] }).at(-1);
  assert.equal(win.dublee, false); assert.equal(win.discard, 'D0:KH');
  assert.deepEqual(win.groups, normal_finish.melds);
});
test('a winner flag alone does not announce an unconfirmed finish', () => {
  assert.equal(marriageAnnouncements({ ...pub, winner: '1' }).filter(e => e.kind === 'win').length, 0);
});
test('fold victory does not claim a completed Dublee or reveal a winning hand', () => {
  const win=marriageAnnouncements({...pub,status:'finished',winner:'1',won_by_fold:true,players:[{...player,finished:true}]}).at(-1);
  assert.equal(win.wonByFold,true);assert.equal(win.dublee,false);
  assert.deepEqual(win.groups,[]);assert.deepEqual(win.winningPair,[]);
});

test('only other players and spectators get a single qualification announcement across discard', () => {
  const groups = [
    {meld_type:'sequence',card_ids:['D0:2C','D0:3C','D0:4C']},
    {meld_type:'sequence',card_ids:['D0:5D','D0:6D','D0:7D']},
    {meld_type:'tunnela',card_ids:['D0:KH','D1:KH','D2:KH']},
  ];
  for (const declarer of [player, {...player,route:'normal',shown_melds:groups}]) {
    const stages = [false,true].map(has_seen_maal => ({...pub,players:[{...declarer,has_seen_maal}]}));
    for (const stage of stages) assert.deepEqual(marriageAnnouncements(stage,'1'),[]);
    for (const viewer of ['2',undefined]) {
      const events = stages.flatMap(stage => marriageAnnouncements(stage,viewer));
      assert.equal(events.length,2);
      assert.equal(new Set(events.map(event => event.id)).size,1);
      assert.deepEqual(events[0].groups,declarer.shown_melds);
    }
  }
});
test('the declarer still receives initial Tunnela and win announcements', () => {
  const initial_tunnelas = [{meld_type:'tunnela',card_ids:['D0:KH','D1:KH','D2:KH']}];
  const events = marriageAnnouncements({...pub,status:'finished',winner:'1',
    players:[{...player,finished:true,initial_tunnelas}]},'1');
  assert.deepEqual(events.map(event=>event.kind),['tunnela','win']);
});
