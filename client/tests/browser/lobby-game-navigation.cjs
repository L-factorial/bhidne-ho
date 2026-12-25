// Disposable guest-enabled local API and Expo export. Public results are fixtures.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { openRoomHatterika } = require('./helpers/open-room-hatterika.cjs');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8117';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const id = name => page.getByTestId(name);
  try {
    const session = await (await page.request.post(site + '/auth/guest', { data: { display_name: 'Maya' } })).json();
    await page.addInitScript(session => sessionStorage.setItem('bhidne.session.v1:' + location.origin,
      JSON.stringify({ session })), session);
    let state = { status: 'idle' };
    const exits = [];
    await page.route('**/distributed/public-play**', route => {
      if (route.request().url().endsWith('/exit')) {
        exits.push(route.request().postDataJSON().match_id);
        state = { status: 'idle' };
      }
      return route.fulfill({ json: state });
    });
    await page.goto(site + '/index.html');
    await id('play-with-friends').click();
    await page.getByRole('button', { name: 'Create game table' }).first().click();
    const sheet = id('create-game-table');
    await sheet.getByRole('tab', { name: 'Hatterika!' }).click();
    const theme = sheet.getByTestId('create-card-theme-selector');
    await theme.click();
    const option = sheet.getByTestId('card-theme-picker').getByRole('radio').nth(1);
    const themeName = await option.getAttribute('aria-label');
    await option.click();
    assert.ok((await theme.innerText()).includes(themeName));
    assert.equal(await sheet.getByTestId('invite-search-anchor').count(), 0);
    await sheet.getByRole('button', { name: 'Create game', exact: true }).click();
    await page.getByText('Join table', { exact: true }).last().click();
    await page.getByText('Add bot', { exact: true }).last().waitFor();
    await page.getByRole('button', { name: 'Back to lobby', exact: true }).last().click();
    await openRoomHatterika(page);
    await page.getByText('Add bot', { exact: true }).last().waitFor();

    for (const game of ['callbreak', 'marriage']) {
      const match_id = (game === 'callbreak' ? 'a' : 'b').repeat(32);
      state = { status: 'finished', match_id, snapshot: {
        match_id, status: 'finished', game_type: game, players: [], rating: 1005, rating_change: 5,
        game: { finished: true, winners: [], turn: {}, phase: 'FINISHED', revision: 10 },
        deal: game === 'callbreak' ? { players: [], tricks: [] } : undefined,
      }};
      await page.reload();
      await id('find-players').click();
      await id('public-results-back').waitFor();
      assert.equal(await id('public-play').getAttribute('aria-hidden'), 'true');
      await id('public-results-back').click();
      await id('public-results-back').waitFor({ state: 'detached' });
      assert.notEqual(await id('public-play').getAttribute('aria-hidden'), 'true');
      for (const type of ['callbreak', 'marriage', 'hatterika']) await id('public-' + type).waitFor();
      assert.equal(exits.at(-1), match_id);
      assert.equal(await id('public-results-back').count(), 0);
      assert.ok((await id('public-marriage').boundingBox()).y > 0);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-700));
    throw error;
  } finally {
    await browser.close();
  }
})();
