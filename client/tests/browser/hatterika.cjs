// Local in-memory API serving the exported Expo app at /index.html.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { openRoomHatterika } = require('./helpers/open-room-hatterika.cjs');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8098';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
    await page.goto(site + '/index.html');
    const click = (label) => page.getByText(label, { exact: true }).last().click();
    const capture = async (name) => {
      if (!process.env.SCREENSHOT_DIR) return;
      await page.waitForTimeout(300);
      await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/hatterika-' + name + '.png' });
    };
    await openRoomHatterika(page);
    const clock = page.getByTestId('hatterika-clock');
    await clock.waitFor();
    assert.match(await clock.innerText(), /30:00|29:5[0-9]/);
    // Seed bots through the API for deterministic multiplayer playback tests.
    const url = site + '/hatterika/' + room.room_id;
    let state = await (await page.request.get(url, { headers })).json();
    for (let i = 0; i < 4; i++) {
      const response = await page.request.post(url, { headers, data: { kind: 'bot', version: state.version } });
      assert.ok(response.ok());
      state = await response.json();
    }
    await page.getByTestId('invite-seat-5').waitFor({ state: 'detached' });
    await click('Start game');
    await clock.filter({ hasText: /1:00|0:5[0-9]/ }).waitFor();
    if (process.env.HATTERIKA_TIMEOUT_TEST) {
      await clock.filter({ hasText: /0:2[0-9]/ }).waitFor({ timeout: 40000 });
      await clock.filter({ hasText: /1:00|0:5[0-9]/ }).waitFor({ timeout: 40000 });
      const state = await (await page.request.get(site + '/hatterika/' + room.room_id, { headers })).json();
      assert.equal(state.rounds.length, 1);
      assert.equal(state.hand.length, 14);
      assert.equal(state.bid, null);
      console.log('Idle clock, bid countdown and automatic bid passed');
      return;
    }
    for (let game = 1; game <= 2; game++) {
      for (let i = 1; i <= 15; i++) {
        await page.getByTestId('hand-attention-collapsed').getByTestId('attention-glow').waitFor();
        assert.equal(await page.getByTestId('hatterika-slot-empty').count(), 1);
        assert.equal(await page.getByTestId('hatterika-slot-locked').count(), 4);
        if (game === 1 && i === 1) await capture('slots');
        await page.getByTestId('hand-attention-collapsed').click();
        assert.equal(await page.getByRole('button', { name: /^(Grid|Arc)$/ }).count(), 0);
        await page.getByTestId('hatterika-card-' + i).click();
        await page.getByTestId('hand-attention-expanded').getByTestId('attention-glow').waitFor();
        const tray = page.getByTestId('hatterika-tray');
        assert.match(await tray.getByTestId('hatterika-score-card').innerText(), /^[+-]\d+$/);
        assert.equal(await tray.getByTestId('hatterika-tray-empty').count(), 1);
        assert.equal(await tray.getByTestId('hatterika-tray-back').count(), 4);
        if (i === 1) await capture('hand-' + game);
        await click('Lock bid ' + i);
        await page.waitForFunction(() => document.querySelector('[data-testid="hatterika-round-backs"]') !== null);
        const started = Date.now();
        assert.equal(await page.getByTestId('hatterika-tray').count(), 0);
        assert.equal(await page.getByTestId('hatterika-slot-locked').count(), 5);
        await page.getByTestId('hatterika-round-faces').waitFor();
        assert.equal(await page.getByTestId('hatterika-slot-revealed').count(), 5);
        const state = await (await page.request.get(site + '/hatterika/' + room.room_id, { headers })).json();
        const round = state.rounds.at(-1);
        const bids = Object.values(round.bids);
        const cancelled = bids.filter((v) => bids.indexOf(v) !== bids.lastIndexOf(v));
        await page.getByTestId('hatterika-round-clashes').waitFor();
        assert.equal(await page.getByTestId('hatterika-cancelled').count(), cancelled.length);
        const leading = round.value > 0 ? Math.max(...bids) : Math.min(...bids);
        const callout = cancelled.length === bids.length || (round.value !== 0 && cancelled.includes(leading));
        if (callout) {
          await page.getByTestId('hatterika-round-callout').waitFor();
          await page.getByTestId('hatterika-round-callout').getByText('Hatterika!', { exact: true }).waitFor();
          assert.equal(await page.getByTestId('hatterika-cancelled').count(), cancelled.length);
        }
        await page.getByTestId('hatterika-round-decision').waitFor();
        const receiver = state.players.find((p) => p.id === round.recipient);
        assert.equal(await page.getByTestId('hatterika-deciding-bid').count(), receiver ? 1 : 0);
        if (receiver) {
          const score = page.getByTestId('hatterika-points-' + receiver.id);
          assert.equal(Number(await score.innerText()), receiver.points - round.value);
          assert.equal(
            Number(await page.getByTestId('hatterika-deciding-bid').innerText()),
            round.bids[receiver.id]
          );
          await page.getByTestId('hatterika-round-result').waitFor();
          assert.equal(Number(await score.innerText()), receiver.points);
        } else {
          assert.equal(await page.getByTestId('hatterika-flight').count(), 0);
          await page.getByTestId('hatterika-round-result').waitFor();
        }
        await page.getByTestId('hatterika-round-result').waitFor({ state: 'detached', timeout: 3000 });
        const elapsed = Date.now() - started;
        const expected = callout ? 7200 : 5200;
        assert.ok(Math.abs(elapsed - expected) < 800, 'Round animation took ' + elapsed + 'ms');
      }
      await page.getByText('Play again', { exact: true }).waitFor();
      await capture('finished');
      if (game === 1) {
        await page.getByTestId('hatterika-game-summary').click();
        await page.getByText('15 / 15', { exact: true }).waitFor();
        await capture('game-summary');
        await click('×');
        await click('Play again');
      }
    }
    await page.getByTestId('hatterika-table-summary').click();
    await page.getByText('Game 2', { exact: true }).waitFor();
    await capture('table-summary');
    const view = await (await page.request.get(site + '/hatterika/' + room.room_id, { headers })).json();
    assert.equal(view.games, 2);
    assert.equal(view.rounds.length, 15);
    for (const player of view.players) {
      assert.equal(player.last, player.points);
      const row = await page.getByTestId('result-player-' + player.id).innerText();
      assert.deepEqual(row.split(/\s+/).slice(-3).map(Number), [
        player.total - player.last,
        player.last,
        player.total,
      ]);
    }
    await click('×');
    for (let i = 0; i < 4; i++) await click('Remove bot');
    await page.getByText('Remove bot', { exact: true }).waitFor({ state: 'hidden' });

    // A second browser context must see the commitment, never its value.
    const peer = await browser.newPage({ viewport: { width: 320, height: 700 } });
    const other = await (
      await peer.request.post(site + '/auth/guest', { data: { display_name: 'Ravi' } })
    ).json();
    const auth = { Authorization: 'Bearer ' + other.token };
    const enter = await peer.request.post(site + '/rooms/' + room.room_id + '/enter', {
      headers: auth,
      data: {},
    });
    assert.ok(enter.ok());
    await peer.addInitScript(
      (value) => sessionStorage.setItem('bhidne.session.v1:' + location.origin, JSON.stringify(value)),
      { session: other, room, game: null }
    );
    await peer.goto(site + '/index.html');
    await openRoomHatterika(peer);
    await page.getByText('Ravi', { exact: true }).last().waitFor();
    // The disposable memory server has no account moderation database.
    for (const screen of [page, peer])
      await screen.route('**/me/community-rules', route => route.fulfill({ json: { accepted: true } }));
    await click('Start game');
    await peer.getByTestId('collapsed-chat').waitFor();
    await capture('social');
    await page.getByTestId('collapsed-chat').click();
    await page.getByLabel('Table message', { exact: true }).fill('Ready to play?');
    await page.getByRole('button', { name: 'Send table message', exact: true }).click();
    await peer.getByTestId('collapsed-chat').getByText('1').waitFor();
    await peer.getByTestId('collapsed-chat').click();
    await peer.getByTestId('table-chat-messages').getByText('Ready to play?').waitFor();
    await capture('chat');
    for (const screen of [page, peer])
      await screen.getByRole('button', { name: 'Close table chat', exact: true }).click();
    await page.getByTestId('collapsed-poke').click();
    const tools = page.getByTestId('poke-tools');
    await tools.getByRole('button', { name: 'Poke Ravi', exact: true }).click();
    await capture('poke');
    await tools.getByRole('button', { name: 'Send Love', exact: true }).click();
    await peer.getByTestId('table-reaction-flight').waitFor();
    await page.getByTestId('hand-attention-collapsed').click();
    await page.getByTestId('hatterika-card-13').click();
    await click('Lock bid 13');
    await page.getByText('Bid locked · Waiting for others', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('attention-glow').count(), 0);
    await peer.getByTestId('hatterika-slot-locked').waitFor();
    for (const screen of [page, peer]) {
      assert.equal(await screen.getByTestId('hatterika-slot-empty').count(), 1);
      assert.equal(await screen.getByTestId('hatterika-slot-locked').count(), 1);
      assert.equal(await screen.getByTestId('hatterika-slot-revealed').count(), 0);
    }
    await peer.getByTestId('attention-glow').waitFor();
    const pending = await (
      await peer.request.get(site + '/hatterika/' + room.room_id, { headers: auth })
    ).json();
    assert.equal(pending.bid, null);
    assert.deepEqual(pending.rounds, []);
    assert.equal(pending.players[0].locked, true);
    await peer.getByTestId('hand-attention-collapsed').click();
    assert.equal(await peer.getByTestId('hatterika-tray-back').count(), 1);
    assert.equal(await peer.getByTestId('hatterika-tray-empty').count(), 1);
    await peer.getByTestId('hatterika-card-5').click();
    await peer.getByText('Lock bid 5', { exact: true }).click();
    for (const screen of [peer, page]) {
      await screen.getByTestId('hatterika-round-decision').waitFor();
      assert.equal(await screen.getByTestId('attention-glow').count(), 0);
      assert.equal(await screen.getByTestId('hatterika-slot-revealed').count(), 2);
      await screen.getByText('13', { exact: true }).last().waitFor();
      await screen.getByText('5', { exact: true }).last().waitFor();
    }
  } finally {
    await browser.close();
  }
})();
