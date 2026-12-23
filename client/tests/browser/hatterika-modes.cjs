// Local web export with guest login. Public HTTP fixtures cover the client only.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const id = (x) => page.getByTestId(x);
    const click = (x) => page.getByText(x, { exact: true }).last().click();
    const bid = async (card, mode) => {
      await id('hand-attention-collapsed').waitFor();
      assert.equal(await id('collapsed-chat').count(), 0);
      assert.equal(await id('collapsed-poke').count(), 0);
      const board = id('hatterika-board');
      const hint = mode === 'practice' ? 'Highest bid wins points' : 'Lowest bid loses points';
      await board.getByText(hint, { exact: true }).waitFor();
      await board.getByText('Matching bids cancel', { exact: true }).waitFor();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          animations: 'disabled',
          path: process.env.SCREENSHOT_DIR + '/hatterika-collapsed-' + mode + '.png',
        });
      await id('hand-attention-collapsed').click();
      await id('hatterika-card-' + card).click();
      const tray = id('hatterika-tray');
      await tray.getByText(hint, { exact: true }).waitFor();
      await tray.getByText('Matching bids cancel', { exact: true }).waitFor();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          animations: 'disabled',
          path: process.env.SCREENSHOT_DIR + '/hatterika-tray-' + mode + '.png',
        });
      const pending = id('hatterika-tray-empty').first();
      assert.equal(await pending.evaluate((el) => getComputedStyle(el).borderTopStyle), 'dotted');
      await click('Lock bid ' + card);
      if (mode === 'practice') {
        await id('hatterika-tray').getByTestId('hatterika-tray-back').first().waitFor();
        assert.ok((await id('hatterika-slot-empty').count()) > 0);
        assert.equal(await id('hatterika-slot-revealed').count(), 0);
      }
      // Check every frame so locator polling cannot skip the 450 ms reveal.
      await page.waitForFunction(() => document.querySelector('[data-testid="hatterika-round-backs"]') !== null);
      assert.equal(await id('hatterika-tray').count(), 0);
      await id('hatterika-round-clashes').getByText(/Matching bids cancelled/).waitFor();
      const callout = id('hatterika-round-callout');
      const decision = id('hatterika-round-decision');
      await callout.or(decision).first().waitFor();
      // Practice ties two low bids for +4. Public play ties the lowest bids for −4.
      if (mode === 'practice') {
        assert.ok(await decision.isVisible());
        assert.equal(await callout.count(), 0);
      } else {
        assert.equal(await callout.innerText(), 'Hatterika!');
      }
      const flight = await board.getByTestId('hatterika-flight').elementHandle();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/hatterika-' + mode + '.png' });
      await id('hand-attention-expanded').click();
      await id('hand-attention-collapsed').waitFor();
      assert.equal(await flight.evaluate((node) => node.isConnected), false);
      const cardBox = await board.getByTestId('hatterika-score-card').boundingBox();
      const tableBox = await board.boundingBox();
      assert.equal(cardBox.width, 62);
      assert.equal(cardBox.height, 85);
      assert.ok(Math.abs(cardBox.x + cardBox.width / 2 - tableBox.x - tableBox.width / 2) < 2);
      assert.ok(Math.abs(cardBox.y + cardBox.height / 2 - tableBox.y - tableBox.height / 2) < 20);
    };
    try {
      await page.goto(site + '/index.html');
      await id('guest-practice').click();
      await id('practice-hatterika').click();
      await page.getByLabel('Table menu', { exact: true }).click();
      await click('Basic Game Rules');
      const rules = id('game-rules-explanation');
      await rules.waitFor();
      assert.match(await rules.innerText(), /What the Heck!/);
      assert.match(await rules.innerText(), /Players tied for first share the victory/);
      await page.getByLabel('Close game rules', { exact: true }).click();
      await click('Start game');
      const save = () =>
        page.evaluate(() => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest.hatterika')));
      await page.waitForFunction(
        () => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest.hatterika'))?.table.card
      );
      assert.equal(await id('hatterika-slot-empty').count(), 4);
      const slots = id('hatterika-slot-empty');
      assert.ok(
        await slots.evaluateAll((els) => els.every((el) => getComputedStyle(el).borderTopStyle === 'dotted'))
      );
      for (let count = 1; count <= 3; count++) {
        await page.waitForFunction(
          (n) =>
            document.querySelectorAll('[data-testid="hatterika-slot-locked"]').length === n &&
            document.querySelectorAll('[data-testid="hatterika-slot-empty"]').length === 4 - n,
          count
        );
        if (count === 1 && process.env.SCREENSHOT_DIR)
          await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/hatterika-pending.png' });
        assert.equal(await id('hatterika-slot-revealed').count(), 0);
      }
      const names = (await save()).roster.slice(0, 3).map(bot => bot.name);
      for (const name of names) await page.getByText(name, { exact: true }).first().waitFor();
      // Force two matching bot bids while the local player wins +4, then show +1.
      await page.evaluate(() => {
        const key = 'bhidne.practice.v1.guest.hatterika';
        const state = JSON.parse(localStorage.getItem(key));
        state.deck = [4, 1, ...state.deck.filter((v) => v !== 4 && v !== 1)];
        state.table.card = 4;
        state.table.players.forEach((p) => (p.locked = false));
        state.bots = state.bots.map((hand, i) => {
          const first = [3, 3, 2][i];
          return [first, ...hand.filter((v) => v !== first)];
        });
        localStorage.setItem(key, JSON.stringify(state));
      });
      await page.reload();
      await id('guest-practice').click();
      await id('practice-hatterika').click();
      assert.equal(await id('hatterika-slot-empty').count(), 4);
      await bid(15, 'practice');
      assert.equal(await id('hatterika-slot-empty').count(), 4);
      assert.equal(await id('hatterika-score-card').innerText(), '+1');
      assert.equal((await save()).table.players[0].points, 4);
      await id('table-leave').click();
      assert.equal(await id('practice-exit').innerText(), 'Save and exit');
      await id('practice-exit-dialog').waitFor();
      await page.waitForTimeout(1400);
      assert.equal(await id('hatterika-slot-empty').count(), 4);
      await page.evaluate(() => {
        const saveItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.endsWith('.hatterika')) {
            Storage.prototype.setItem = saveItem;
            throw new Error('Simulated save failure');
          }
          return saveItem.call(this, key, value);
        };
      });
      await id('practice-exit').click();
      await id('practice-unsaved-exit').waitFor();
      await id('practice-continue').click();
      await page.getByLabel('Table menu', { exact: true }).click();
      await id('practice-menu-exit').click();
      await id('practice-change').click();
      await id('practice-hatterika').click();
      await id('practice-open-exit').click();
      await id('practice-exit').click();
      await id('guest-practice').waitFor();
      assert.equal((await save()).table.rounds.length, 1);
      const session = await (
        await page.request.post(site + '/auth/guest', { data: { display_name: 'Maya' } })
      ).json();
      await page.addInitScript(
        (value) => sessionStorage.setItem('bhidne.session.v1:' + location.origin, JSON.stringify(value)),
        { session }
      );
      const match = 'a'.repeat(32);
      const players = ['1', '2', '3'].map((id) => ({
        id,
        name: 'Seat ' + id,
        points: 0,
        total: 0,
        last: 0,
        bot: false,
        winner: false,
        locked: id !== '1',
        avatar: null,
      }));
      const table = {
        match,
        me: '1',
        players,
        rounds: [],
        card: -4,
        carry: 0,
        hand: Array.from({ length: 15 }, (_, i) => i + 1),
        bid: null,
        seated: true,
        host: false,
        finished: false,
        games: 0,
        remaining_ms: 60000,
      };
      let state = { status: 'idle', waiting: {} };
      await page.route('**/distributed/public-play**', (route) => {
        const op = route.request().url().split('/').pop();
        if (op.startsWith('leaderboard?')) {
          const game = new URL(route.request().url()).searchParams.get('game');
          const me = {
            rank: 1,
            name: 'Green Fox 008',
            rating: game === 'hatterika' ? 1267 : 1050,
            games: 14,
            total: 14,
            gain: 95,
            tier: 'gold',
          };
          return route.fulfill({ json: { me, leaders: [me], qualifying_games: 10 } });
        }
        if (op === 'join') state = { status: 'offered', game: 'hatterika', offer_id: 'test', seconds: 90 };
        if (op === 'accept')
          state = { status: 'playing', game: 'hatterika', match_id: match, hatterika: table };
        if (op === 'action') {
          const action = route.request().postDataJSON();
          assert.equal(action.command, 'BID');
          assert.equal(action.expected_revision, 0);
          assert.equal(action.payload.card, 2);
          table.rounds.push({ bids: { 1: 2, 2: 2, 3: 8 }, value: -4, card: -4, recipient: '3' });
          table.card = 5;
          table.hand.splice(1, 1);
          players[2].points = -4;
          players.forEach((p) => (p.locked = false));
        }
        return route.fulfill({ json: state });
      });
      await page.reload();
      await click('Public Play');
      await click('Rankings');
      await page.getByRole('tab', { name: 'Hatterika!' }).click();
      await id('my-standing').getByText(/1267/).waitFor();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/hatterika-ranking.png' });
      await click('Back to Public Play');
      await id('public-hatterika').getByRole('button').click();
      await click('Join queue');
      await click('I’m ready');
      await page.getByRole('button', { name: 'Game menu', exact: true }).click();
      assert.equal(await id('game-preferences').getByRole('button').count(), 3);
      assert.equal(await id('hatterika-menu-drawer').getByTestId('table-theme-picker').count(), 0);
      await id('game-preference-theme').click();
      await id('app-theme-sheet').waitFor();
      await page.getByLabel('Close themes', { exact: true }).click();
      await bid(2, 'public');
      assert.deepEqual(errors, []);
      console.log('Practice and public clash playback passed');
    } catch (e) {
      console.log(errors, await page.locator('body').innerText());
      throw e;
    }
  } finally {
    await browser.close();
  }
})();
