// Run against the guest-enabled disposable memory API serving the Expo export.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { openRoomHatterika } = require('./helpers/open-room-hatterika.cjs');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8117';
const button = (page, name) => page.getByRole('button', { name, exact: true }).last();

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const pages = [];
  async function guest(display_name) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    pages.push(page);
    page.setDefaultTimeout(8000);
    const session = await (await page.request.post(site + '/auth/guest', { data: { display_name } })).json();
    assert.ok(session.token);
    await page.addInitScript(session => sessionStorage.setItem('bhidne.session.v1:' + location.origin,
      JSON.stringify({ session })), session);
    return { page, session };
  }
  async function lobby(page) {
    await page.goto(site + '/index.html');
    await page.getByTestId('play-with-friends').click();
  }
  async function select(page, session) {
    await page.getByLabel('Find player to invite').last().fill(session.user_id);
    await page.getByTestId('invite-player-suggestions').last().getByRole('button').first().click();
  }
  async function switchGames(page) {
    await lobby(page);
    await button(page, 'Create game table').click();
    const sheet = page.getByTestId('create-game-table');
    await sheet.getByRole('tab', { name: 'Hatterika!' }).click();
    await button(sheet, 'Create game').click();
    await page.getByTestId('hatterika-board').waitFor();
    await lobby(page);
    await page.getByRole('button', { name: /^Leave Table · Hatterika/ }).click();
    await button(page, 'Leave table').click();
    await page.getByTestId('hatterika-room-card').waitFor({ state: 'detached' });
    await button(page, 'Create game table').click();
    await sheet.getByRole('tab', { name: 'Call Break' }).click();
    await button(sheet, 'Create game').click();
    await page.getByTestId('waiting-hand-area').waitFor();
    assert.equal(await page.getByTestId('hatterika-board').count(), 0);
  }
  try {
    await switchGames((await guest('Ekraj')).page);
    const { page, session } = await guest('Maya');
    const friend = await guest('Ravi');
    const third = await guest('Sara');
    await lobby(page);
    await button(page, 'Create game table').click();
    const sheet = page.getByTestId('create-game-table');
    await sheet.getByRole('tab', { name: 'Hatterika!' }).click();
    await select(page, friend.session);
    await button(sheet, 'Create game').click();
    const waitingTray = page.getByTestId('waiting-hand-area');
    await waitingTray.getByTestId('hand-attention-collapsed').waitFor();
    assert.ok(await waitingTray.getByTestId('hand-attention-collapsed').isDisabled());
    const seats = page.getByTestId('hatterika-board').getByTestId(/^invite-seat-/);
    await seats.nth(3).waitFor();
    assert.equal(await seats.count(), 4);
    assert.equal(await button(page, 'Invite people').count(), 0);
    assert.equal(await button(page, 'Add bot').count(), 0);
    const board = page.getByTestId('hatterika-board');
    const start = board.getByTestId('hatterika-center-start');
    assert.ok(await start.isDisabled());
    assert.equal(await page.getByRole('button', { name: 'Start game', exact: true }).count(), 1);
    const area = await board.boundingBox();
    const action = await start.boundingBox();
    assert.ok(Math.abs(action.x + action.width / 2 - area.x - area.width / 2) < 3);
    assert.ok(Math.abs(action.y + action.height / 2 - area.y - area.height / 2) < 40);
    const end = page.getByTestId('table-end');
    assert.ok((await end.boundingBox()).x > 330);
    if (process.env.HATTERIKA_SCREENSHOT) await page.screenshot({ path: process.env.HATTERIKA_SCREENSHOT });
    await end.click();
    await button(page, 'Cancel').click();
    await seats.first().click();
    await page.getByTestId('seat-invite-input').fill(third.session.user_id);
    await page.getByTestId('seat-invite-player-' + third.session.user_id).click();
    await page.getByTestId('seat-invite-popover').waitFor({state:'hidden'});
    await lobby(third.page);
    await third.page.getByTestId('hatterika-room-card').waitFor();
    await lobby(friend.page);
    await friend.page.getByTestId('hatterika-room-card').click();
    await button(friend.page, 'Join table').click();
    // The reservation can arrive before the room directory on a cold launch.
    await page.route('**/rooms', route => route.fulfill({ json: [] }));
    await page.route('**/rooms/*/enter', route => route.abort());
    await lobby(page);
    await page.getByRole('tab', { name: /Hatterika/ }).click();
    await page.getByTestId('hatterika-room-card').filter({ hasText: 'Return to table' }).click();
    await seats.nth(2).waitFor();
    await page.unroute('**/rooms');
    await page.unroute('**/rooms/*/enter');
    assert.equal(await seats.count(), 3);
    assert.ok(await start.isEnabled());
    await friend.page.getByTestId('hatterika-board').getByText('Waiting for the host').waitFor();
    await friend.page.getByTestId('invite-seat-3').waitFor();
    await friend.page.getByTestId('waiting-hand-area').waitFor();
    assert.equal(await friend.page.getByTestId('table-end').count(), 0);
    await button(page, 'Player profile · Ravi').click();
    await button(page, 'Add friend').click();
    await page.getByText('Friend request sent', { exact: true }).last().waitFor();
    await button(page, 'Close player profile').click();
    await page.getByTestId('table-leave').click();
    await button(page, 'Leave table').click();
    await page.getByTestId('hatterika-clock').waitFor({state:'detached'});
    await page.getByTestId('room-hero').waitFor();
    const listings = await page.request.get(site + '/hatterika', { headers: { Authorization: 'Bearer ' + session.token } });
    assert.deepEqual(await listings.json(), []);
    await openRoomHatterika(page);
    await page.getByTestId('hatterika-clock').waitFor();
    await button(page, 'Player profile · Ravi').waitFor();
    await friend.page.getByTestId('table-end').click();
    await button(friend.page, 'End game for everyone').click();
    await friend.page.getByTestId('hatterika-clock').waitFor({ state: 'detached' });
    await button(page, 'Join table').waitFor();
    assert.equal(await waitingTray.count(), 0);
    await button(page, 'Join table').click();
    await waitingTray.waitFor();
    await end.waitFor();
    await openRoomHatterika(friend.page);
    await button(page, 'Player profile · Ravi').waitFor();
    await button(page, 'Start game').click();
    await seats.first().waitFor({ state: 'detached' });
    await waitingTray.waitFor({ state: 'detached' });
    await page.getByTestId('hatterika-hand-dock').getByTestId('hand-attention-collapsed').click();
    await page.getByTestId('hatterika-tray').waitFor();
    await end.waitFor({ state: 'hidden' });
    await page.getByTestId('hand-attention-expanded').click();
    await end.waitFor();
  } catch (error) {
    for (const page of pages) console.error((await page.locator('body').innerText()).slice(-450));
    throw error;
  } finally {
    await browser.close();
  }
})();
