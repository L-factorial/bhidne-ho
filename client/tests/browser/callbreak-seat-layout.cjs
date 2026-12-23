// Local game-stats fixtures with all plays visible before collection.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { fixture } = require('./game-stats.cjs');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const count of [4, 5]) for (const width of [393, 320, 1280]) {
      const f = await fixture(browser, 'callbreak', count, width, false, snapshot => {
        Object.assign(snapshot.deal.players[0], { bid: 2, tricks_won: 1 });
        snapshot.game.current_trick.plays.push({ player_id: 1, card: 'JD' });
      });
      const { page } = f;
      if (width === 393) await page.setViewportSize({ width, height: 852 });
      const hand = page.getByTestId('hand-attention-expanded');
      if (await hand.isVisible()) await hand.click();
      await page.getByTestId('trick-play-1').waitFor();
      await page.waitForTimeout(500);
      const wins = page.getByTestId('table-current-win-1');
      const bid = page.getByTestId('table-current-bid-1');
      assert.equal(await wins.innerText(), '1');
      assert.equal(await bid.innerText(), '2');
      assert.ok((await wins.boundingBox()).x < (await bid.boundingBox()).x);
      const color = node => getComputedStyle(node).color;
      assert.notEqual(await wins.locator(':scope > *').first().evaluate(color), await bid.evaluate(color));
      if (width === 393 && count === 4) {
        const waitForOpacity = limit => page.waitForFunction(limit => {
          const win = document.querySelector('[data-testid="table-current-win-1"]');
          const opacity = Number(getComputedStyle(win).opacity);
          return limit < .5 ? opacity < limit : opacity > limit;
        }, limit);
        await waitForOpacity(.48);
        await waitForOpacity(.98);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForTimeout(600);
        assert.equal(await wins.evaluate(node => getComputedStyle(node).opacity), '1');
      }
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/callbreak-' + count + '-' + width + '.png' });
      const bounds = id => page.getByTestId(id).boundingBox();
      for (let i = 1; i <= count; i++) {
        const seat = await bounds('table-seat-' + i);
        const play = await bounds('trick-play-' + i);
        if (i === 2 || i === count) {
          assert.ok(i === 2 ? play.x >= seat.x + seat.width : play.x + play.width <= seat.x);
          assert.ok(Math.abs(play.y + play.height / 2 - seat.y - seat.height / 2) < 8);
        } else {
          assert.ok(i === 1 ? play.y + play.height <= seat.y : play.y >= seat.y + seat.height);
          assert.ok(Math.abs(play.x + play.width / 2 - seat.x - seat.width / 2) < 2);
        }
      }
      assert.deepEqual(f.errors, []);
      await f.context.close();
    }
  } finally { await browser.close(); }
})();
