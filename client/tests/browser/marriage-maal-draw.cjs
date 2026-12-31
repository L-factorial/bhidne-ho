// Run against a local web export. Replay the UI commands through the Marriage engine.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8194';
assert.ok(['localhost','127.0.0.1'].includes(new URL(site).hostname));
function replay(commands, scenario, previous) {
  const raw = execFileSync(process.env.TEST_PYTHON || '.venv/bin/python',
    ['tests/browser_maal_fixture.py', JSON.stringify(commands), scenario],
    {cwd:root, encoding:'utf8', env:{...process.env, PYTHONPATH:root}});
  const view = JSON.parse(raw);
  // Replaying a deal creates fresh table and match identifiers.
  return previous ? JSON.parse(raw.replaceAll(view.match_id, previous.match_id)
    .replaceAll(view.table.table_id, previous.table.table_id)) : view;
}

async function check(browser, publicPlay, source, scenario) {
  const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce'});
  page.setDefaultTimeout(7000);
  const errors = [], commands = [];
  page.on('pageerror', e => errors.push(e.message));
  const room = {room_id:'room',name:'Family',creator_id:'u0',members:['u0','u1']};
  const pendingDraw = Promise.withResolvers();
  let snapshot = replay([], scenario);
  const rejected = new Set();
  const lost = new Set();
  await page.addInitScript(room => {
    localStorage.setItem('bhidne.language','en');
    sessionStorage.setItem('bhidne.session.v1:'+location.origin,JSON.stringify({
      session:{user_id:'u0',token:'fixture'},room,game:'marriage'
    }));
  }, publicPlay ? null : room);
  await page.routeWebSocket('**/*', ws => {
    ws.send(JSON.stringify({type:'CONNECTED'}));
    ws.onMessage(raw => {
      if (JSON.parse(raw).type === 'HEARTBEAT') ws.send(JSON.stringify({type:'HEARTBEAT_ACK'}));
    });
  });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (url.origin !== site) return route.abort();
    if (p === '/' || p.startsWith('/assets/') || p.startsWith('/_expo/')) return route.continue();
    if (p.endsWith('/action')) {
      const cmd = req.postDataJSON();
      assert.equal(cmd.match_id, snapshot.match_id);
      if (scenario === 'retry' && cmd.command !== 'DISCARD_CARD' && !rejected.has(cmd.command)) {
        rejected.add(cmd.command);
        return route.fulfill({status:409, json:{detail:'Rejected by test'}});
      }
      const prior = commands.find(c => c.command_id === cmd.command_id);
      if (prior) {
        assert.deepEqual(cmd, prior);
        return route.fulfill({json:snapshot});
      }
      commands.push(cmd);
      if (cmd.command === 'DRAW_CARD') await pendingDraw.promise;
      snapshot = replay(commands, scenario, snapshot);
      snapshot.action_ack = {command_id:cmd.command_id,status:'accepted',revision:snapshot.game.revision};
      if (scenario === 'lost' && !lost.has(cmd.command)) {
        lost.add(cmd.command);
        return route.abort();
      }
    }
    let json = [];
    if (p.startsWith('/distributed/public-play')) json = publicPlay ?
      {status:'playing',match_id:snapshot.match_id,snapshot,
        action_confirmed:commands.some(c=>c.command_id===url.searchParams.get('check_command'))} : {status:'idle',waiting:{}};
    else if (p.startsWith('/test-games/room')) json = snapshot;
    else if (p === '/me/profile' || p === '/auth/me') json = {user_id:'u0',display_name:'Player 1',username:'player1'};
    else if (p === '/me/community-rules') json = {accepted:true,version:'2026-10-01'};
    else if (p === '/friends') json = {friends:[],incoming:[],outgoing:[],online_friend_ids:[]};
    else if (p === '/rooms') json = [room];
    else if (p.startsWith('/rooms/room')) json = {...room,is_member:true};
    await route.fulfill({json});
  });
  const id = name => page.getByTestId(name);
  try {
    await page.goto(site);
    if (publicPlay) await id('find-players').click();
    else await page.getByRole('button',{name:/Return to table|Watch/}).first().click();
    await id('marriage-table').waitFor();
    if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
    const skip = scenario === 'skip-show';
    if (skip) {
      pendingDraw.resolve();
      const eligible = id('marriage-maal-eligibility');
      await eligible.waitFor();
      await id('marriage-hand-draw').getByRole('button',{name:'Tap to take from deck'}).click();
      await id('marriage-hand-card-D0:6S').click();
      assert.ok(snapshot.marriage.private.actions.kinds.includes('show_initial_melds'));
      await id('marriage-discard-action').click();
      await id('marriage-hand-card-D0:6S').waitFor({state:'detached'});
      assert.equal(snapshot.marriage.private.hand.length,21);
      assert.equal(snapshot.marriage.private.maal,null);
      await eligible.waitFor({state:'attached'});
      if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
      await id('marriage-hand-draw').getByRole('button',{name:source==='stock'?'Tap to take from deck':'Tap to take from discard'}).click();
      if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
    }
    await id('marriage-maal-eligibility').getByRole('button').click();
    const overlay = id('marriage-maal-overlay');
    const confirm = overlay.getByRole('button',{name:'Confirm & show'});
    if (scenario === 'first') {
      await confirm.click();
      await id('marriage-see-maal-step').waitFor();
      assert.deepEqual(commands.map(c=>c.command), ['SHOW_INITIAL_MELDS']);
      assert.equal(snapshot.marriage.private.hand.length,21);
      assert.deepEqual(errors, []);
      console.log('PASS', publicPlay?'Public Play':'Friends & Family', 'show before first draw');
      return;
    }
    if (scenario === 'dublee') await overlay.getByRole('button',{name:'Next option'}).click();
    if (!skip) {
      await id('marriage-maal-draw').waitFor();
      assert.equal(await confirm.count(), 0);
      const draw = overlay.getByRole('button',{name:source==='stock'?'Tap to take from deck':'Tap to take from discard'});
      if (scenario === 'retry') {
        await draw.click();
        await overlay.getByRole('alert').first().waitFor();
        assert.equal(snapshot.marriage.private.hand.length,21);
      }
      await draw.click();
      await overlay.getByText('Updating game…').waitFor();
      assert.equal(await id('marriage-maal-draw').count(), 0);
      assert.equal(await confirm.count(), 0);
      pendingDraw.resolve();
    }
    await confirm.waitFor();
    assert.equal(snapshot.marriage.private.hand.length, 22);
    assert.equal(await id('marriage-maal-draw').count(), 0);
    if (scenario === 'dublee') {
      assert.equal(await overlay.getByRole('tab',{name:'Dublee'}).getAttribute('aria-selected'),'true');
      assert.match(await id('marriage-option-label').innerText(), /2\/8/);
    }
    if (scenario === 'retry') {
      await confirm.click();
      await overlay.getByRole('alert').first().waitFor();
      assert.equal(snapshot.marriage.private.hand.length,22);
    }
    await confirm.click();
    await id('marriage-maal-discard-hint').waitFor();
    if (skip) assert.deepEqual(commands.slice(0,2).map(c=>c.command), ['DRAW_CARD','DISCARD_CARD']);
    const current = commands.slice(skip ? 2 : 0);
    assert.deepEqual(current.map(c=>c.command), ['DRAW_CARD',scenario === 'dublee' ? 'SHOW_DUBLEES' : 'SHOW_INITIAL_MELDS']);
    assert.equal(current[0].payload.source, source);
    assert.equal(snapshot.marriage.private.maal, null);
    await id(/^marriage-hand-card-/).first().click();
    await id('marriage-discard-action').click();
    await id('marriage-see-maal-step').waitFor();
    assert.equal(commands.length,skip ? 5 : 3);
    assert.ok(snapshot.marriage.private.maal);
    assert.deepEqual(errors, []);
    console.log('PASS', publicPlay?'Public Play':'Friends & Family', source, scenario);
  } catch (e) {
    console.error(errors, (await page.locator('body').innerText()).slice(-500));
    throw e;
  } finally { pendingDraw.resolve(); await page.close(); }
}
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    for (const mode of [true,false]) {
      for (const [source, scenario] of [['stock','skip-show'], ['discard','skip-show'], ['stock','first'], ['stock','dublee'], ['discard','retry'], ['stock','lost']]) {
        if (process.env.TEST_MAAL_SCENARIO && scenario !== process.env.TEST_MAAL_SCENARIO) continue;
        await check(browser,mode,source,scenario);
      }
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
