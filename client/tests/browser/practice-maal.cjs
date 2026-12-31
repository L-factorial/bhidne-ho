// Run with node --experimental-strip-types against a local web export.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function run() {
  const { start } = await import('../../src/practice/session.ts');
  const { maalOptions } = await import('../../src/multiplayer/maalProgress.ts');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const source of ['stock', 'discard']) {
      for (const scenario of ['skip-show', 'dublee', 'first-turn', 'completes-run', 'already-eligible', 'draw-in-preview', 'wait-for-bot']) {
        if (process.env.TEST_MAAL_SCENARIO && scenario !== process.env.TEST_MAAL_SCENARIO) continue;
        const completesRun = scenario === 'completes-run';
        const dublee = scenario === 'dublee';
        const first = scenario === 'first-turn';
        const beforeDraw = first && source === 'stock';
        const inPreview = dublee || scenario === 'draw-in-preview' || scenario === 'wait-for-bot';
        const match = start('marriage', 'normal', dublee ? 4 : 2, '', { declarations: false });
        const s = match.round;
        const pool = [...s.stock, ...s.discard, ...s.seats.flatMap(p => p.hand)];
        const take = (face, deck = 0) => {
          const index = pool.findIndex(c => c.card_id === 'D' + deck + ':' + face);
          assert.ok(index >= 0);
          return pool.splice(index, 1)[0];
        };
        // Six disjoint runs leave another three after confirming the first show.
        s.seats[0].hand = ['S', 'C', 'H'].flatMap(suit => [2,3,4,8,9,10].map(rank => take(rank + suit)));
        s.seats[0].hand.push(...['2D','6D','9D'].map(face => take(face)));
        s.seats[0].first = first;
        if (dublee) {
          pool.push(...s.seats[0].hand);
          // The 9H draw adds a competing Sequence route to a Dublee-only hand.
          s.seats[0].hand = ['2S','3S','4S','7H','8H','2D','6D','10D'].flatMap(face => [take(face), take(face,1)])
            .concat(['AC','4C','6C','8C','QC'].map(face => take(face)));
        }
        if (completesRun) {
          // Break four of the six runs. The draw restores exactly one.
          for (const [i, face] of [[2,'AD'],[5,'4D'],[8,'8D'],[11,'JD']]) {
            pool.push(s.seats[0].hand[i]);
            s.seats[0].hand[i] = take(face);
          }
        }
        assert.equal(maalOptions(s.seats[0].hand, dublee).length === 0, completesRun);
        s.discard = [take(source === 'discard' && dublee ? '9H' : completesRun && source === 'discard' ? '4S' : 'KD')];
        const top = take(source === 'stock' && dublee ? '9H' : completesRun && source === 'stock' ? '4S' : 'QD');
        if (scenario === 'wait-for-bot' || scenario === 'skip-show') {
          const waiting = scenario === 'wait-for-bot';
          s.turn = waiting ? 1 : 0;
          // Leave the bot one discard, with no qualifying runs.
          s.seats[1].hand = ['S','C','H','D'].flatMap(suit => [2,4,6,8,10].map(rank => 'D1:' + rank + suit))
            .concat(waiting ? ['D1:QS','D1:QC'] : ['D1:QS']).map(id => pool.splice(pool.findIndex(c => c.card_id === id), 1)[0]);
        } else for (const seat of s.seats.slice(1)) seat.hand = pool.splice(0, 21);
        s.stock = [...pool, top];
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
        page.setDefaultTimeout(6000);
        await page.addInitScript(saved => {
          localStorage.setItem('bhidne.language', 'en');
          if (!localStorage.getItem('bhidne.practice.v1.guest')) localStorage.setItem('bhidne.practice.v1.guest', JSON.stringify({ saved: { marriage: saved }, stats: {} }));
        }, match);
        if (scenario === 'wait-for-bot') await page.clock.install();
        await page.goto(process.env.TEST_WEB_URL || 'http://127.0.0.1:8194');
        const id = name => page.getByTestId(name);
        async function resume() {
          for (const name of ['guest-practice', 'practice-marriage', 'practice-resume']) await id(name).click();
        }
        await resume();
        if (scenario === 'skip-show') {
          await id('marriage-maal-eligibility').waitFor({state:'attached'});
          await id('marriage-stock-spot').click();
          if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
          await id('marriage-hand-card-D0:QD').click();
          await id('marriage-discard-action').click();
          await page.waitForFunction(() => {
            const round = JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.marriage.round;
            return round.turn === 0 && round.seats[0].hand.length === 21 && !round.seats[0].hand.some(c => c.card_id === 'D0:QD');
          }, undefined, {timeout:15000});
          await id('marriage-maal-eligibility').waitFor({state:'attached'});
        }
        if (!inPreview && !beforeDraw) {
          if (scenario === 'skip-show' && await id('marriage-hand-draw').isVisible()) {
            await id('marriage-hand-draw').getByRole('button',{name:source==='stock'?'Tap to take from deck':'Tap to take from discard'}).click();
          } else await id('marriage-' + source + '-spot').click();
          await page.waitForFunction(() => JSON.parse(localStorage.getItem('bhidne.practice.v1.guest')).saved.marriage.round.seats[0].hand.length === 22);
          if (scenario === 'already-eligible') {
            await page.reload();
            await resume();
          }
        }
        const eligible = id('marriage-maal-eligibility');
        await eligible.waitFor({state:'attached'});
        if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
        await eligible.getByRole('button').click();
        const confirm = id('marriage-maal-overlay').getByRole('button', { name: 'Confirm & show' });
        if (scenario === 'wait-for-bot') {
          assert.ok(await confirm.isDisabled());
          assert.equal(await id('marriage-maal-draw').count(), 0);
          await page.clock.fastForward(1500);
        }
        if (dublee) {
          await id('marriage-maal-overlay').getByRole('button', { name: 'Next option' }).click();
          assert.match(await id('marriage-option-label').innerText(), /2\/8/);
        }
        if (inPreview) {
          const draw = id('marriage-maal-draw');
          await draw.waitFor();
          assert.equal(await confirm.count(), 0);
          await draw.getByRole('button', { name: source === 'stock' ? 'Tap to take from deck' : 'Tap to take from discard' }).click();
          await draw.waitFor({ state: 'detached' });
        }
        await confirm.waitFor();
        if (dublee) {
          assert.equal(await id('marriage-maal-overlay').getByRole('tab', {name:'Dublee'}).getAttribute('aria-selected'), 'true');
          assert.match(await id('marriage-option-label').innerText(), /2\/8/);
        }
        await confirm.click();
        if (first) {
          await id('marriage-see-maal-step').waitFor();
          assert.equal(await id('marriage-maal-discard-hint').count(), 0);
          await page.close();
          console.log('PASS first turn show', beforeDraw ? 'before drawing' : 'after drawing');
          continue;
        }
        await id('marriage-recorded-declarations').waitFor();
        await id('marriage-maal-discard-hint').waitFor();
        if (scenario === 'already-eligible') {
          await page.reload();
          await resume();
          if (await id('hand-attention-collapsed').isVisible()) await id('hand-attention-collapsed').click();
          await id('marriage-maal-discard-hint').waitFor();
        }
        assert.equal(await eligible.count(), 0);
        await id(/^marriage-hand-card-/).first().click();
        await id('marriage-discard-action').click();
        await id('marriage-see-maal-step').waitFor();
        await page.close();
        console.log('PASS Marriage practice draw, show and reveal from', source, scenario);
      }
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
