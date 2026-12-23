// Run against the local guest-enabled API serving the web export.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { openRoomHatterika } = require('./helpers/open-room-hatterika.cjs');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8098';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const id = (name) => page.getByTestId(name);
    const tap = (name) => id(name).click();
    const open = async (game, ne = false) => {
      await page.getByRole('button', { name: ne ? 'टेबल मेनु' : 'Table menu', exact: true }).click();
      const drawer = id(game + '-menu-drawer');
      await drawer.waitFor();
      assert.equal(await drawer.getByTestId('game-preferences').getByRole('button').count(), 3);
      assert.equal(await drawer.getByTestId('table-theme-picker').count(), 0);
      assert.equal(await drawer.getByText(ne ? 'भाषा' : 'Language', { exact: true }).count(), 1);
      assert.ok(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      return drawer;
    };
    const check = async (game, mode) => {
      const drawer = await open(game);
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          path: process.env.SCREENSHOT_DIR + '/' + mode + '-' + game + '-preferences.png',
        });
      await tap('game-preference-theme');
      await id('app-theme-sheet').waitFor();
      await tap('table-theme-heritage');
      await page.getByLabel('Close themes', { exact: true }).click();
      await open(game);
      assert.match(await id('game-preference-theme').innerText(), /Patan Sampada/);
      await tap('game-preference-cards');
      await id('game-card-theme-sheet').waitFor();
      await page.getByLabel('Close card themes', { exact: true }).click();
      await open(game);
      await tap('game-preference-language');
      await id('language-menu').getByRole('radio', { name: 'नेपाली' }).click();
      await open(game, true);
      assert.match(await id('game-preference-language').innerText(), /नेपाली/);
      await tap('game-preference-language');
      await id('language-menu').getByRole('radio', { name: 'English' }).click();
      await drawer.waitFor({ state: 'hidden' });
      console.log('Passed', mode, game);
    };
    await page.goto(site + '/index.html');
    await tap('guest-practice');
    for (const game of ['hatterika', 'marriage', 'callbreak', 'flush']) {
      await tap('practice-' + game);
      if (game !== 'hatterika') await tap('practice-start');
      await check(game, 'practice');
      await tap('practice-open-exit');
      await tap('practice-change');
    }
    const session = await (
      await page.request.post(site + '/auth/guest', { data: { display_name: 'Maya' } })
    ).json();
    const headers = { Authorization: 'Bearer ' + session.token };
    const room = await (
      await page.request.post(site + '/rooms', { headers, data: { name: 'Cards' } })
    ).json();
    assert.ok(room.room_id);
    await page.addInitScript(
      (value) => sessionStorage.setItem('bhidne.session.v1:' + location.origin, JSON.stringify(value)),
      { session, room, game: null }
    );
    await page.reload();
    await openRoomHatterika(page);
    await check('hatterika', 'room');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
