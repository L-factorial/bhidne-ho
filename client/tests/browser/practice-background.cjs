// Run against a local web export. React Native Web maps visibility to AppState.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8194';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const game of ['marriage', 'callbreak', 'flush', 'hatterika']) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      page.setDefaultTimeout(7000);
      const id = name => page.getByTestId(name);
      const hatterika = game === 'hatterika';
      const board = id(hatterika ? 'hatterika-board' : game + '-play-viewport');
      const key = 'bhidne.practice.v1.guest' + (hatterika ? '.hatterika' : '');
      const saved = () => page.evaluate(k => localStorage.getItem(k), key);
      async function visibility(hidden) {
        await page.evaluate(value => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'hidden' : 'visible' });
          Object.defineProperty(document, 'hidden', { configurable: true, value });
          document.dispatchEvent(new Event('visibilitychange'));
          return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        }, hidden);
      }
      await page.goto(site + '/index.html');
      await id('guest-practice').click();
      await id('practice-' + game).click();
      if (hatterika) await page.getByText('Start game', { exact: true }).click();
      else await id('practice-start').click();
      await board.waitFor();
      await page.waitForFunction(([k,g]) => {
        const value = JSON.parse(localStorage.getItem(k));
        return g === 'hatterika' ? value?.table.card : value?.saved[g];
      }, [key, game]);
      await visibility(true);
      const before = await saved();
      await page.waitForTimeout(1600);
      assert.equal(await saved(), before, game + ' advanced in the background');
      await visibility(false);
      await board.waitFor();
      assert.equal(await id('practice-exit-dialog').count(), 0);
      assert.equal(await saved(), before);
      if (hatterika) {
        await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).table.players.some(p => p.bot && p.locked), key);
      }
      await page.getByLabel('Table menu', { exact: true }).click();
      await id('practice-menu-exit').click();
      await id('practice-exit-dialog').waitFor();
      await visibility(true);
      await visibility(false);
      await id('practice-continue').waitFor();
      const resume = await id('practice-continue').boundingBox();
      const exit = await id('practice-exit').boundingBox();
      assert.ok(resume.y < exit.y);
      await id('practice-continue').click();
      await id('practice-exit-dialog').waitFor({ state: 'hidden' });
      await board.waitFor();
      console.log(game, 'resumed automatically and preserved manual pause');
      await page.close();
    }
  } finally { await browser.close(); }
})();
