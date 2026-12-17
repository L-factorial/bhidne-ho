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
      await id('hand-attention-collapsed').click();
      await id('hatterika-card-' + card).click();
      await click('Lock bid ' + card);
      await id('hatterika-round-backs').waitFor();
      assert.equal(await id('hatterika-tray').count(), 0);
      await id('hatterika-round-callout').waitFor();
      assert.equal(await id('hatterika-round-callout').innerText(), 'Hatterika!');
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/hatterika-' + mode + '.png' });
      await id('hand-attention-collapsed').waitFor();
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
      await page.waitForFunction(() => localStorage.getItem('bhidne.practice.v1.guest.hatterika'));
      await bid((await save()).bots[0][0], 'practice');
      await page.getByLabel('Pause practice', { exact: true }).click();
      await id('practice-hatterika').click();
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
