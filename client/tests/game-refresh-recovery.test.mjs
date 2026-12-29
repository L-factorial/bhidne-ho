import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { LivePresentation } from '../src/multiplayer/LivePresentation.ts';
import { committedSnapshot } from '../src/multiplayer/committedSnapshot.ts';
import { DurableCommandClient } from '../src/multiplayer/DurableCommandClient.ts';
import { DistributedGameCommandClient, GameConfirmationPending } from '../src/multiplayer/DistributedGameCommandClient.ts';

// Exercise the screen's refresh closure with controlled retries and no native timers.
const file = new URL('../src/components/RoomGameControl.tsx', import.meta.url);
const source = ts.createSourceFile(file.pathname, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
function findRefresh(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'refresh') return node;
  return ts.forEachChild(node, findRefresh);
}
const refreshCode = ts.transpile(findRefresh(source).getText() + '\nrefresh;', {target: ts.ScriptTarget.ES2022});

function screen(commandClient, snapshot) {
  const presentation = new LivePresentation();
  presentation.activity(false);
  presentation.activity(true);
  const state = {busy: true, synced: true, notice: 'confirming'};
  const noop = () => {};
  const pending = {current: false};
  const refresh = vm.runInNewContext(refreshCode, {
    DistributedGameCommandClient, commandClient, presentation, committedSnapshot, pending, transport: {snapshot},
    controller: new AbortController(), generation: {current: 1}, runtime: true,
    selectedMatch: {current: 'match'}, snapshotRef: {current: null},
    refreshing: false, refreshFailed: false, schedule: noop, setTimeout, clearTimeout,
    GameConfirmationPending, ui: key => key, retryingError: error => error.message,
    setBusy: value => state.busy = value, setSynced: value => state.synced = value,
    setActionNotice: value => state.notice = value,
    setRefreshError: noop, setError: noop, setSnapshot: noop,
  });
  return {refresh, state, pending};
}

for (const [game_type, action] of [['marriage', 'DRAW_CARD'], ['callbreak', 'PLAY_CARD'], ['flush', 'BET']]) {
  test(game_type + ' unlocks after a failed resume read without resubmitting the confirmed move', async () => {
    const view = {game_type, room_id: 'room', table_id: 'table', match_id: 'match',
      table_revision: 9, durable_game_id: 'game', game: {revision: 3}};
    const next = {...view, game: {revision: 4}, table_revision: 10};
    let submits = 0, reads = 0;
    const commands = new DurableCommandClient({
      async submit({body: {command_id}}) {
        submits++;
        return {command_id, lane_id: 'lane', sequence: 1, status: 'accepted',
          status_reference: {lane_id: 'lane', command_id},
          outcome: {command_id, status: 'accepted', revision: 4, detail: null}};
      },
      status: async () => assert.fail('already confirmed'),
    });
    const client = new DistributedGameCommandClient(commands, async () => next, s => s);
    assert.equal(client.submit(view, action), true);
    const {refresh, state} = screen(client, async () => {
      if (++reads === 1) throw Error('offline');
      return next;
    });
    await refresh();
    assert.equal(client.pending, false);
    assert.equal(state.synced, false);
    assert.equal(state.busy, true);
    await refresh();
    assert.equal(state.synced, true);
    assert.equal(state.busy, false);
    assert.equal(state.notice, '');
    assert.equal(submits, 1);
    assert.equal(reads, 2);
  });
}

for (const owner of ['command', 'foreground']) {
  test('resume read cannot unlock a pending ' + owner + ' operation', async () => {
    const snapshot = {match_id: 'match'};
    const client = {pending: false, refresh: async () => ({snapshot})};
    const {refresh, state, pending} = screen(client, async () => {
      if (owner === 'command') client.pending = true;
      else pending.current = true;
      return snapshot;
    });
    await refresh();
    assert.equal(state.busy, true);
    assert.equal(state.notice, 'confirming');
  });
}

test('a new distributed table screen requests one authoritative initial snapshot', async () => {
  const reads=[];
  const client=new DistributedGameCommandClient(new DurableCommandClient({}),async (_,invalidate)=>{
    reads.push(invalidate);
    return {match_id:'match',status:'waiting'};
  },s=>s);
  const {refresh,state}=screen(client,async()=>assert.fail('duplicate read'));
  await refresh();
  assert.deepEqual(reads,[true]);
  assert.equal(state.busy,false);
});
