// Run against an isolated web export with browser_game_stats_fixtures.py snapshots.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { fixture } = require('./game-stats.cjs');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const kind of ['flush', 'marriage', 'callbreak']) {
      const f = await fixture(browser, kind, 4, 390);
      const { page } = f;
      const closed = page.getByTestId('hand-attention-collapsed');
      const open = page.getByTestId('hand-attention-expanded');
      if (await open.isVisible()) await open.click();
      await closed.waitFor();
      // Each notify changes the decision to a side show, discard, or bid.
      async function update() {
        const next = page.waitForResponse(async response => {
          if (!response.url().includes('/test-games/room') || !response.ok()) return false;
          const data = await response.json();
          return kind === 'flush' ? !!data.flush.public.pending_side_show
            : kind === 'marriage' ? data.marriage.public.phase === 'must_discard'
            : data.game.phase === 'BIDDING';
        });
        f.notify();
        await next;
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      await update();
      await closed.waitFor();
      await closed.click();
      await open.waitFor();
      if (kind === 'flush') await page.getByRole('button', { name: 'Accept side-show', exact: true }).waitFor();
      await update();
      await open.waitFor();
      await page.getByTestId('game-stats-toggle').click();
      await closed.waitFor();
      await page.getByTestId('game-stats-close').click();
      await open.waitFor();
      assert.deepEqual(f.errors, []);
      await f.context.close();
      console.log('PASS', kind, 'manual tray choice survives game updates and summary');
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
