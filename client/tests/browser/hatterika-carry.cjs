// Local guest practice. Restore a game after a clash and play another matching bid.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(13000);
    const id = name => page.getByTestId(name);
    const board = id('hatterika-board');
    const enter = async () => {
      await id('guest-practice').click();
      await id('practice-hatterika').click();
    };
    const capture = async name => {
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/carry-' + name + '.png' });
    };
    const key = 'bhidne.practice.v1.guest.hatterika';
    await page.goto(process.env.TEST_WEB_URL + '/index.html');
    await enter();
    await page.getByText('Start game', { exact: true }).click();
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.table.card, key);
    await page.evaluate(k => {
      const game = JSON.parse(localStorage.getItem(k));
      game.deck = [-4, -3, 1, ...game.deck.filter(n => ![6, -4, -3, 1].includes(n))];
      const t = game.table;
      t.rounds = [{ card: 6, value: 6, bids: {0: 1, 1: 1, 2: 1, 3: 1}, recipient: null }];
      t.carry = 6;
      t.card = -4;
      t.hand = t.hand.slice(1);
      game.bots = game.bots.map(() => [...t.hand]);
      t.players.forEach((p, i) => {
        p.locked = false;
        p.points = [12, -5, 0, 3][i];
      });
      localStorage.setItem(k, JSON.stringify(game));
    }, key);
    await page.reload();
    await enter();
    const check = async (area, carried, draw, total, hint) => {
      await area.getByText(hint, {exact:true}).waitFor();
      assert.equal(await area.getByTestId('hatterika-carried').innerText(), 'Carried ' + carried);
      assert.equal(await area.getByTestId('hatterika-score-card').innerText(), draw);
      assert.equal(await area.getByTestId('hatterika-total').innerText(), 'Total ' + total);
    };
    const high = ['+6', '-4', '+2', 'Highest bid wins points'];
    for (const [width, height] of [[320, 568], [320, 680], [390, 844]]) {
      await page.setViewportSize({width, height});
      await check(board, ...high);
      await page.waitForTimeout(300);
      const exit = await id('table-leave').boundingBox();
      const hand = await id('hatterika-hand-dock').boundingBox();
      const table = await board.boundingBox();
      assert.ok(table.y + table.height <= hand.y, 'the whole board fits above the collapsed tray');
      assert.ok(hand.y - exit.y - exit.height >= 5, 'exit clears the collapsed tray');
      await capture(width + '-' + height);
    }
    for (const card of [2, 3]) {
      const expected = card === 2 ? high : ['+2', '-3', '-1', 'Lowest bid loses points'];
      await check(board, ...expected);
      if (card === 2) {
        await id('hand-attention-collapsed').click();
        const scores = id(/^hatterika-(tray-)?points-/);
        await id('hatterika-tray-points-0').waitFor();
        for (const prefix of ['hatterika-points-', 'hatterika-tray-points-']) {
          const labels = id(new RegExp('^' + prefix));
          assert.deepEqual(await labels.allTextContents(), ['+12', '-5', '0', '+3']);
          const colors = await labels.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).color));
          assert.equal(new Set(colors).size, 3);
        }
        const opacity = () => scores.evaluateAll(nodes => nodes.map(n => Number(getComputedStyle(n).opacity)));
        const samples = [];
        for (let i = 0; i < 8; i++) {
          samples.push(await opacity());
          await page.waitForTimeout(120);
        }
        for (let i = 0; i < 8; i++) {
          const values = samples.map(frame => frame[i]);
          assert.ok(Math.max(...values) - Math.min(...values) > .2, 'each score pulses');
        }
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.waitForTimeout(350);
        assert.deepEqual(await opacity(), Array(8).fill(1));
      }
      await check(id('hatterika-tray'), ...expected);
      await id('hatterika-card-' + card).click();
      await capture('drawer-' + card);
      await page.getByText('Lock bid ' + card, {exact:true}).click();
      await id('hatterika-round-faces').waitFor();
      await check(board, ...expected);
      await id('hatterika-round-result').waitFor();
      await id('hand-attention-expanded').waitFor();
    }
    await check(board, '-1', '+1', '0', 'No points');
    await capture('zero');
    console.log('PASS Hatterika carry, sign changes, consecutive clashes, reveal and zero');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
