const { skipPracticeDeclaration } = require('./helpers/practice-declaration.cjs');
// Run against a local web export. Guests must not make gameplay requests.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8194';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const errors = [],
      calls = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (['fetch', 'xhr', 'websocket'].includes(r.resourceType()) && !r.url().includes('/assets/'))
        calls.push(r.url());
    });
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => localStorage.setItem('bhidne.language', 'en'));
    const id = (x) => page.getByTestId(x);
    const tap = (x) => id(x).click();
    const config = async () => {
      await page.getByLabel('Table menu', { exact: true }).click();
      await page.getByLabel('Game Config', { exact: true }).click();
      await id('practice-config').waitFor();
    };
    const openExit = async () => {
      if (await id('hand-attention-expanded').isVisible()) await tap('hand-attention-expanded');
      const viewport = await id(/^(marriage|callbreak|flush)-play-viewport$/).boundingBox();
      const exit = await id('table-leave').boundingBox();
      assert.ok(exit.y >= viewport.y && exit.y + exit.height <= viewport.y + viewport.height + 1, 'exit is inside the table area');
      assert.equal(await id('table-end').count(), 0);
      await tap('table-leave');
      await id('practice-exit-dialog').waitFor();
      assert.equal(await id('practice-exit').innerText(), 'Save and exit');
    };
    const save = () => page.evaluate(() => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')));
    await page.goto(site);
    await id('guest-practice').getByText('Play with Bot', { exact: true }).waitFor();
    await tap('guest-practice');
    await tap('practice-marriage');
    await tap('practice-count-2');
    await tap('practice-start');
    await id('marriage-play-viewport').waitFor();
    await skipPracticeDeclaration(page);
    assert.equal(await page.getByText('Table summary', { exact: true }).count(), 0);
    await id('marriage-player-1').getByTestId('player-avatar-image').waitFor();
    await config();
    await tap('practice-speed-fast');
    await tap('practice-level-hard');
    await tap('practice-done');
    await tap('marriage-stock-spot');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.marriage.round.seats[0].hand.length === 22);
    await tap('hand-attention-collapsed');
    await page
      .getByTestId(/^marriage-hand-card-/)
      .first()
      .click();
    await tap('marriage-discard-action');
    await id('marriage-stock-spot').waitFor();
    await page.waitForFunction(
      () => {
        const game = JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.marriage;
        return game.revision >= 6 && game.round.turn === 0;
      }
    );
    await id('hand-attention-expanded').waitFor();
    await tap('game-stats-toggle');
    await tap('game-stats-close');
    await id('hand-attention-expanded').waitFor();
    await openExit();
    const saved = (await save()).saved.marriage;
    assert.equal(saved.round.config.speed, 'fast');
    assert.equal(saved.round.difficulty, 'hard');
    assert.equal(saved.round.turn, 0);
    assert.equal(saved.round.seats[0].hand.length, 21);
    await tap('practice-exit');
    await page.reload();
    await tap('guest-practice');
    await tap('practice-marriage');
    await tap('practice-resume');
    await id('marriage-stock-spot').waitFor();
    assert.deepEqual((await save()).saved.marriage, saved);
    if (await id('hand-attention-collapsed').isVisible()) await tap('hand-attention-collapsed');
    await page.getByRole('button', { name: 'Fold', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm fold', exact: true }).click();
    await id('round-results-table').waitFor();
    const botMaal = Number(await id('result-maal-2').innerText());
    assert.equal(Number(await id('result-points-1').innerText()), -10 - botMaal);
    assert.equal(Number(await id('result-points-2').innerText()), 10 + botMaal);
    await tap('result-player-2');
    await id('result-hand-2').waitFor();
    await tap('practice-change');
    await tap('practice-callbreak');
    await tap('practice-settings');
    await tap('practice-deals-3');
    await tap('practice-speed-fast');
    await tap('practice-done');
    await tap('practice-start');
    await config();
    assert.equal(await id('practice-deals-1').count(), 0);
    assert.equal((await save()).saved.callbreak.round.config.deals, 3);
    await tap('practice-done');
    await page.getByText('Flip all', { exact: true }).click();
    await page.getByLabel('Bid', { exact: true }).click();
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.callbreak.round.bids.length === 4
    );
    await page
      .getByTestId(/^callbreak-hand-card-/)
      .last()
      .click();
    await page.getByLabel('Play selected card', { exact: true }).click();
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.callbreak.round.history.length === 1
    );
    await id('hand-attention-expanded').waitFor();
    await openExit();
    await tap('practice-change');
    await tap('practice-flush');
    await tap('practice-count-2');
    await tap('practice-start');
    await config();
    await tap('practice-done');
    await openExit();
    await tap('practice-continue');
    await tap('hand-attention-collapsed');
    await page.getByText('See cards', { exact: true }).click();
    await page.getByText('Fold', { exact: true }).click();
    await id('flush-fold-confirmation').getByText('Confirm fold', { exact: true }).click();
    const result = id('flush-show-overlay');
    await result.waitFor();
    assert.match(await result.getByTestId('flush-result-winner').innerText(), /Winner: .+/);
    assert.equal(await result.getByTestId('flush-card-arc').count(), 2);
    await result.getByText('You', { exact: true }).waitFor();
    await result.locator('[data-testid^="flush-card-front-"]:not([aria-hidden="true"])').nth(5).waitFor();
    if (process.env.SCREENSHOT_DIR) await page.screenshot({path: process.env.SCREENSHOT_DIR + '/practice-flush-result.png'});
    await result.getByRole('button', { name: 'Close final show' }).click();
    await id('practice-again').waitFor();
    assert.equal((await save()).stats.flush.played, 1);
    assert.equal((await save()).saved.flush, undefined);
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, []);
    await tap('practice-online');
    await id('guest-practice').waitFor({ state: 'hidden' });
    console.log('Passed guest practice, bot turns, resume, completion and sign-in');
  } finally {
    await browser.close();
  }
})();
