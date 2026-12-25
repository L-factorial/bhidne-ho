const { skipPracticeDeclaration } = require('./helpers/practice-declaration.cjs');
// Local fixtures only. No production session, invites or match writes.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL || 'http://127.0.0.1:8194';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(12000);
    const errors = [],
      writes = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const actor = { user_id: 'u1', display_name: 'Art' };
    const room = {
      room_id: 'room',
      name: 'Family',
      members: ['u0', 'u1'],
      tables: [{ match_id: 'm', game_type: 'marriage', status: 'waiting' }],
    };
    let invites = [],
      messages = [],
      friends = [],
      state = { status: 'queued', game: 'callbreak', request_id: 'q', seconds: 500 };
    await page.addInitScript((site) => {
      localStorage.setItem('bhidne.language', 'en');
      sessionStorage.setItem(
        'bhidne.session.v1:' + site,
        JSON.stringify({ session: { user_id: 'u0', token: 'fixture' } })
      );
    }, site);
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        p = url.pathname;
      if (url.origin !== site) return route.abort();
      if (p === '/' || p.startsWith('/assets/') || p.startsWith('/_expo/') || p === '/favicon.ico')
        return route.continue();
      if (req.method() !== 'GET' && /public-play|invitations/.test(p)) writes.push(p);
      const data = {
        '/auth/me': { user_id: 'u0', display_name: 'Ekraj', avatar_url: 'preset:male_07' },
        '/me/community-rules': { accepted: true },
        '/distributed/public-play': state,
        '/friends': { incoming: friends, friends: [], outgoing: [], online_friend_ids: [] },
        '/notifications': messages,
        '/test-games/invitations': invites,
        '/rooms/room': room,
      };
      await route.fulfill({ json: data[p] ?? [] });
    });
    const id = (x) => page.getByTestId(x);
    const tap = (x) => id(x).click();
    const saved = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('bhidne.practice.v1.account.u0')).saved.marriage);
    const banner = id('practice-alert');
    await page.goto(site);
    await tap('practice-bots');
    await tap('practice-marriage');
    await tap('practice-start');
    await skipPracticeDeclaration(page);
    await id('marriage-stock-spot').waitFor();
    await id('marriage-player-1').getByTestId('player-avatar-image').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="marriage-player-1"] img')?.src.includes('male_07'));
    const hand = await saved();
    messages = [{ id: 'c1', kind: 'chat', actor, read: false, payload: { scope: 'direct' } }];
    await banner.getByText(/New message from Art/).waitFor();
    await banner.getByLabel('Dismiss').click();
    friends = [actor];
    await banner.getByText(/Friend request from Art/).waitFor();
    await banner.waitFor({ state: 'hidden' });
    state = { status: 'offered', game: 'callbreak', offer_id: 'offer', seconds: 60 };
    await banner.getByText(/Call Break match found/).waitFor();
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/match.png' });
    const countdown = await banner.innerText();
    await page.waitForTimeout(1200);
    assert.notEqual(await banner.innerText(), countdown);
    await tap('practice-keep-playing');
    await page.waitForTimeout(2300);
    assert.equal(await banner.count(), 0);
    assert.deepEqual(await saved(), hand);
    await tap('marriage-stock-spot');
    await tap('hand-attention-collapsed');
    await page
      .getByTestId(/^marriage-hand-card-/)
      .first()
      .waitFor();
    state = { ...state, offer_id: 'offer-2' };
    await tap('practice-join');
    await id('public-play').getByText('I’m ready', { exact: true }).waitFor();
    const drawn = await saved();
    assert.equal(drawn.round.seats[0].hand.length, 22);
    state = { status: 'idle' };
    await id('public-play').getByLabel('Back', { exact: true }).click();
    await tap('practice-bots');
    await tap('practice-marriage');
    await tap('practice-resume');
    await page
      .getByTestId(/^marriage-hand-card-/)
      .first()
      .waitFor();
    assert.deepEqual(await saved(), drawn);
    invites = [
      {
        id: 'i',
        room_id: 'room',
        match_id: 'm',
        room_name: 'Family',
        inviter: actor,
        table_name: 'Sunday',
        game_type: 'marriage',
        seated: 1,
        capacity: 4,
        seat_available: true,
      },
    ];
    await banner.getByText(/Art invited you to Sunday/).waitFor();
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/invite.png' });
    await tap('practice-join');
    await page.getByText(/Family · 2/).waitFor();
    assert.deepEqual(await saved(), drawn);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log('PASS signed-in practice alerts, dismissal, countdown, resume and invitation preview');
  } finally {
    await browser.close();
  }
})();
