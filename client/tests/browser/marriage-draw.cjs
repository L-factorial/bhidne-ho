const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { fixture } = require('./game-stats.cjs');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const source of ['discard', 'stock']) for (const expanded of [false, true]) {
      const f = await fixture(browser, 'marriage', 4, source === 'discard' ? 390 : 320, false, s => {
        Object.assign(s.marriage.public, { current_player_id: '1', phase: 'must_draw', maal_selected: false, tunnela_declaration_pending: false });
        s.marriage.private.maal = null;
        s.marriage.private.actions = { kinds: ['draw'], drawable_sources: ['stock', 'discard'], discardable_card_ids: [], blocked_sources: [] };
      });
      const { page } = f;
      const piles = page.getByTestId('marriage-card-spots');
      await piles.getByText('Tap to draw', { exact: true }).first().waitFor();
      assert.equal(await piles.getByText('Tap to draw', { exact: true }).count(), 1);
      const hint = await piles.getByText('Tap to draw', { exact: true }).boundingBox();
      const table = await page.getByTestId('marriage-player-grid').boundingBox();
      assert.ok(Math.abs(hint.x + hint.width / 2 - table.x - table.width / 2) <= 1, 'draw hint centered on the table');
      assert.doesNotMatch(await page.getByTestId('marriage-player-grid').innerText(), /Connection unknown|Maal not selected yet/);
      if (process.env.SCREENSHOT_DIR && !expanded)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/marriage-draw-' + page.viewportSize().width + '.png' });
      if (expanded) await page.getByTestId('hand-attention-collapsed').click();
      const draws = [];
      await page.route('**/test-games/room/action', route => {
        const action = route.request().postDataJSON();
        draws.push([action.command, action.payload.source]);
        return route.fulfill({ status: 409, json: { detail: 'Fixture rejection' } });
      });
      const response = page.waitForResponse('**/test-games/room/action');
      const group = expanded ? page.getByTestId('marriage-hand-draw') : piles;
      await group.getByText(source === 'stock' ? /^Deck ·/ : expanded ? 'Discard pile' : 'Last discard').click();
      await response;
      assert.deepEqual(draws, [['DRAW_CARD', source]]);
      assert.deepEqual(f.errors, []);
      await f.context.close();
      console.log('PASS one tap', source, expanded ? 'tray' : 'table');
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
