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
    const page = await browser.newPage({viewport:{width:390,height:844}});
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
    await page.getByLabel('Find player to invite').last().fill(friend.session.user_id);
    await page.getByTestId('invite-player-suggestions').last().getByRole('button').first().click();
    await button(sheet,'Create game').click();
    await page.getByTestId('hatterika-board').waitFor();
    await lobby(friend.page);
    await friend.page.getByRole('button',{name:/^Join · /}).click();
    await friend.page.getByTestId('hatterika-board').waitFor();
    await lobby(page);
    await page.getByRole('tab',{name:/Hatterika/}).click();
    assert.equal(await page.getByTestId('hatterika-room-card').count(),0);
    await page.getByRole('button',{name:/^Return to table · /i}).click();
    await page.getByTestId('hatterika-center-start').click();
    await page.getByTestId('hand-attention-collapsed').click();
    await page.getByTestId('hatterika-card-13').click();
    await button(page,'Lock bid 13').click();
    await friend.page.getByTestId('hatterika-slot-locked').waitFor();
    await friend.page.getByTestId('hand-attention-collapsed').click();
    await friend.page.getByTestId('hatterika-card-5').click();
    await button(friend.page,'Lock bid 5').click();
    await page.getByTestId('hatterika-deciding-bid').waitFor();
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
