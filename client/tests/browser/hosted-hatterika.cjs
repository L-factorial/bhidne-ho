// Distributed-original web export served beside a disposable local gateway.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL;
assert.ok(['localhost','127.0.0.1'].includes(new URL(site).hostname));
const button = (page, name) => page.getByRole('button', {name, exact:true}).last();

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const pages = [], errors = [];
  async function player(name) {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    pages.push(page);
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    const username = name + Date.now();
    const response = await page.request.post(site+'/auth/signup', {data:{
      username, email:username+'@example.test', display_name:name,
      community_rules_version:'2026-10-01', password:'local-test-password-42',
    }});
    assert.equal(response.status(),201);
    const session = await response.json();
    await page.addInitScript(session => sessionStorage.setItem('bhidne.session.v1:'+location.origin,JSON.stringify({session})),session);
    return {page, session};
  }
  async function lobby(page) {
    await page.goto(site+'/index.html');
    await button(page, "Continue to app").click({timeout:3000}).catch(()=>{});
    await page.getByTestId('play-with-friends').click();
  }
  try {
    const {page} = await player('Maya');
    const friend = await player('Ravi');
    await lobby(page);
    await button(page,'Create game table').click();
    const sheet = page.getByTestId('create-game-table');
    await sheet.getByRole('tab',{name:'Hatterika!'}).click();
    await button(sheet,'Create game').click();
    await page.getByTestId('hatterika-board').waitFor();
    const popover = page.getByTestId('seat-invite-popover');
    await page.getByTestId('invite-seat-5').click();
    await popover.waitFor();
    await page.getByTestId('seat-invite-dismiss').click({position:{x:4,y:4}});
    await popover.waitFor({state:'hidden'});
    await page.getByTestId('invite-seat-2').click();
    await page.getByTestId('seat-invite-input').fill(friend.session.user_id);
    const recipient = page.getByTestId('seat-invite-player-' + friend.session.user_id);
    await recipient.waitFor();
    const box = await popover.boundingBox();
    assert.ok(box.width < 230 && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height < 844);
    await recipient.click();
    await popover.waitFor({state:'hidden'});
    await lobby(friend.page);
    await friend.page.getByRole('button',{name:/^Join · /}).click();
    await friend.page.getByTestId('hatterika-board').waitFor();
    await lobby(page);
    await page.getByRole('tab',{name:/Hatterika/}).click();
    assert.equal(await page.getByTestId('hatterika-room-card').count(),0);
    await page.getByRole('button',{name:/^Return to table · /i}).click();
    await page.getByTestId('hatterika-center-start').click();
    await friend.page.getByTestId('waiting-hand-area').waitFor({state:'detached'});
    await friend.page.getByTestId('hand-attention-collapsed').tap();
    await friend.page.getByTestId('hatterika-tray').waitFor();
    await friend.page.getByTestId('hand-attention-expanded').tap();
    await page.getByTestId('collapsed-poke').tap();
    await button(page,'Poke Ravi').tap();
    const love = button(page,'Send Love');
    const endpoint = '**/distributed/ephemeral';
    await page.route(endpoint, route => route.fulfill({status:429,json:{detail:'Please wait before sending another poke.'}}), {times:1});
    const failed = page.waitForResponse(endpoint);
    await love.tap();
    assert.equal((await failed).status(),429);
    await page.waitForFunction(() => !document.querySelector('[aria-label="Send Love"]')?.matches(':disabled,[aria-disabled="true"]'));
    assert.equal(await page.getByTestId('poke-tools').getByRole('alert').count(),0);
    const retry = page.waitForResponse(endpoint);
    await love.tap();
    const response = await retry;
    assert.equal(response.request().postDataJSON().body.payload.recipient_user_id,friend.session.user_id);
    assert.equal(response.status(),200);
    await page.getByTestId('poke-tools').waitFor({state:'hidden'});
    assert.equal(await page.getByTestId('game-social-controls').count(),0);
    await page.getByTestId('hand-attention-collapsed').waitFor();
    const theme = page.getByTestId('summary-theme-picker');
    const language = page.getByTestId('summary-language-picker');
    const viewport = await page.getByTestId('hatterika-play-viewport').boundingBox();
    const left = await theme.boundingBox(), right = await language.boundingBox();
    assert.ok(left.x < 10 && right.x + right.width > 380);
    assert.equal(left.y, viewport.y);
    assert.equal(right.y, viewport.y);
    await theme.click();
    await page.getByTestId('app-theme-sheet').waitFor();
    await button(page, 'Close themes').click();
    await language.click();
    await page.getByTestId('language-menu').getByRole('radio', {name:'English', exact:true}).click();
    await page.getByTestId('language-menu').waitFor({state:'hidden'});
    await page.getByTestId('hand-attention-collapsed').click();
    await page.getByTestId('hatterika-tray').waitFor();
    const dock = page.getByTestId('hatterika-hand-dock');
    assert.deepEqual(await dock.getByTestId('hand-area-outline').boundingBox(), await dock.boundingBox());
    const actions = page.getByTestId(/^table-(leave|end)$/);
    assert.equal(await actions.count(), 0, 'expanded cards hide both table actions');
    await page.getByTestId('hand-attention-expanded').click();
    await page.getByTestId('hand-attention-collapsed').waitFor();
    assert.equal(await actions.count(), 2, 'collapsing the tray restores both actions');
    await page.getByTestId('hand-attention-collapsed').click();
    await page.getByTestId('hatterika-card-13').click();
    await button(page,'Lock bid 13').click();
    await friend.page.getByTestId('hatterika-slot-locked').waitFor();
    await friend.page.getByTestId('hand-attention-collapsed').click();
    await friend.page.getByTestId('hatterika-card-5').click();
    await button(friend.page,'Lock bid 5').click();
    await page.getByTestId('hatterika-deciding-bid').waitFor();
    const [leave, end, banner, chat, poke] = await Promise.all(
      ['table-leave', 'table-end', 'hatterika-round-decision', 'collapsed-chat', 'collapsed-poke']
        .map(id => page.getByTestId(id).boundingBox())
    );
    assert.equal(await page.getByTestId('game-social-controls').count(), 0);
    assert.ok(chat.x === banner.x && poke.x + poke.width === banner.x + banner.width);
    assert.ok(chat.y >= banner.y && poke.y === chat.y, 'chat and poke flank the round message');
    assert.ok(leave.x < 10 && end.x + end.width > 380, 'actions occupy opposite table corners');
    for (const action of [leave, end]) {
      const gap = banner.y - action.y - action.height;
      assert.ok(gap >= 0 && gap <= 20, 'actions sit just above the round banner');
    }
    await page.getByTestId('table-leave').click();
    await button(page,'Leave Table').click();
    for (const current of pages) await current.getByTestId('hatterika-board').waitFor({state:'detached'});
    await lobby(page);
    await button(page,'Create game table').click();
    await sheet.getByRole('tab',{name:'Call Break'}).click();
    await button(sheet,'Create game').click();
    await page.getByTestId('waiting-hand-area').waitFor();
    assert.equal(await page.getByTestId('hatterika-board').count(),0);
    assert.deepEqual(errors,[]);
  } catch (failure) {
    for (const page of pages) console.error((await page.locator('body').innerText()).slice(-600));
    console.error(errors);
    throw failure;
  } finally { await browser.close(); }
})();
