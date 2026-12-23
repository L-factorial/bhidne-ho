// Use a disposable, guest-enabled local API serving the web export.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8117';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const errors = [], pages = [], users = [];
  async function api(path, seat, data) {
    const response = await fetch(site + path, {
      headers: { 'Content-Type': 'application/json', ...(users[seat] && {Authorization: 'Bearer ' + users[seat].token}) },
      method: data ? 'POST' : 'GET', body: JSON.stringify(data),
    });
    const body = await response.json();
    assert.ok(response.ok, path + ' ' + JSON.stringify(body.detail));
    return body;
  }
  try {
    for (const display_name of ['Maya', 'Ravi']) users.push(await api('/auth/guest', null, {display_name}));
    const room = await api('/rooms', 0, { name: 'Flush friends' });
    await api('/rooms/' + room.room_id + '/enter', 1, {});
    const root = '/test-games/' + room.room_id;
    const { match_id } = await api(root, 0, {game_type: 'flush', player_count: 2});
    await api(root + '/join', 1, {match_id});
    await api(root + '/table/lock', 0, {match_id});
    await api(root + '/start', 0, {match_id, rules_revision: 0});
    async function act(command) {
      const { game } = await api(root, 0);
      await api(root + '/action', game.turn.player_id - 1, {
        match_id, expected_revision: game.revision, command_id: crypto.randomUUID(), command, payload: {},
      });
    }
    await act('DEAL_CARDS');
    await act('SKIP_CUT');
    await act('SEE_CARDS');
    // A third, spectator session skips the finished snapshot entirely.
    const spectator = await api('/auth/guest', null, {display_name:'Arjun'});
    users.push(spectator);
    await api('/rooms/' + room.room_id + '/enter', 2, {});
    for (const session of users) {
      const page = await browser.newPage({ viewport: {width:390, height:844} });
      pages.push(page);
      page.setDefaultTimeout(6500);
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(value => sessionStorage.setItem('bhidne.session.v1:' + location.origin,
        JSON.stringify(value)), {session, room, game:'flush'});
      await page.goto(site + '/index.html');
      await page.getByRole('button', {name:/Return to table|Watch/}).first().click();
      await page.getByTestId('flush-table').waitFor();
    }
    const first = (await api(root, 0)).game.turn.player_id - 1;
    const beforeShow = await api(root, 2);
    await pages[2].route(site + root + '**', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const view = await response.json();
      if (view.flush?.public.settlement) return route.fulfill({json:beforeShow});
      return route.fulfill({response});
    });
    await act('SHOW');
    for (const page of pages) await page.getByTestId('flush-final-show').waitFor();
    await pages[first].getByRole('button', {name:'Close final show'}).click();
    await pages[1-first].getByTestId('flush-final-show').getByRole('button', {name:'Reveal cards'}).click();
    for (const page of pages.slice(0, 2)) {
      const overlay = page.getByTestId('flush-show-overlay');
      await overlay.getByTestId('flush-round-result').waitFor();
      const state = await api(root, 0);
      const winner = state.flush.public.settlement.winner_ids[0];
      const player = state.flush.participants.find(p => p.player_id === winner);
      assert.equal(await overlay.getByTestId('flush-result-winner').innerText(), 'Winner: ' + player.display_name);
      await overlay.locator('[data-testid^="flush-card-front-"]:not([aria-hidden="true"])').nth(5).waitFor();
      if (process.env.SCREENSHOT_DIR) {
        await page.waitForTimeout(300);
        await page.screenshot({path: process.env.SCREENSHOT_DIR + '/flush-social-' + pages.indexOf(page) + '.png'});
      }
    }
    // A fast host can start the next deal while the guest is reading the result.
    await pages[0].getByRole('button', {name:'Close final show'}).click();
    await api(root + '/table/lock', 0, {match_id});
    const last = await api(root, 0);
    const nextDeal = pages[1].waitForResponse(async response => {
      if (!response.url().includes(root) || response.request().method() !== 'GET') return false;
      return (await response.json()).flush?.public.round_number === 2;
    });
    await api(root + '/start', 0, {match_id, rules_revision:last.flush_settings.rules_revision});
    await nextDeal;
    await pages[1].waitForTimeout(250);
    assert.ok(await pages[1].getByTestId('flush-round-result').isVisible(), 'guest keeps the result until dismissed');
    const recovered = pages[2].getByTestId('flush-round-result');
    await recovered.waitFor();
    assert.equal(await pages[2].getByTestId('flush-result-winner').innerText(),
      await pages[1].getByTestId('flush-result-winner').innerText());
    await recovered.locator('[data-testid^="flush-card-front-"]:not([aria-hidden="true"])').nth(5).waitFor();
    await pages[1].getByRole('button', {name:'Close final show'}).click();
    await pages[1].getByTestId('flush-show-overlay').waitFor({state:'hidden'});
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors);
    for (const page of pages) console.error((await page.locator('body').innerText()).slice(-600));
    throw error;
  } finally { await browser.close(); }
})();
