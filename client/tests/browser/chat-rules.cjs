// Local in-memory API and legacy web build. Only use disposable guest accounts.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site=process.env.TEST_WEB_URL||'http://localhost:8081';
const base=process.env.TEST_API_URL||(process.env.TEST_WEB_URL?site:'http://localhost:8000');
for(const url of [site,base])assert.ok(['localhost','127.0.0.1'].includes(new URL(url).hostname));
async function api(path, user, body) {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${user.token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await r.json(); assert.ok(r.ok, JSON.stringify(value)); return value;
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const kind of ['callbreak', 'marriage', 'flush']) {
      const count = kind === 'callbreak' ? 4 : 2;
      const users = await Promise.all(Array.from({ length: count + 1 }, (_, i) => api('/auth/guest', null, { display_name: `Friend ${i}` })));
      const room={room_id:'chat-'+kind+'-'+Date.now(),name:'Chat rules',members:users.map(u=>u.user_id)};
      for(const user of users){
        await api(`/rooms/${room.room_id}/enter`,user,{});
      }
      const root = `/test-games/${room.room_id}`, initial = await api(root, users[0], { game_type: kind, player_count: count });
      const body = { match_id: initial.match_id };
      for (const user of users.slice(1, count)) await api(root + '/join', user, body);
      await api(root + '/table/join-queue', users[count], body);
      const contexts = [], errors = [];
      async function pageFor(user, width) {
        const context = await browser.newContext({ viewport: { width, height: 900 } }); contexts.push(context);
        // The memory backend has no moderation database.
        await context.route(base+'/me/community-rules',route=>route.fulfill({json:{accepted:true,version:'2026-10-01',muted_until:null}}));
        await context.addInitScript(({ user, room, kind, base }) => sessionStorage.setItem('bhidne.session.v1:'+base, JSON.stringify({ session: user, room, game: kind })), { user, room, kind, base });
        const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
        page.setDefaultTimeout(8000);await page.goto(site);await page.getByTestId('room-hero').waitFor();return page;
      }
      const player = await pageFor(users[1], 1280), viewer = await pageFor(users[count], 360);
      const chat=page=>page.getByRole('button',{name:'Room chat',exact:true}).last();
      for(const page of [player,viewer]){
        await chat(page).click();
        await page.getByTestId('room-chat-window').waitFor();
        await chat(page).click();
        await page.getByTestId('room-chat-window').waitFor({state:'hidden'});
      }
      await api(`/rooms/${room.room_id}/chat`, users[0], { text: 'Hello from Friend 0' });
      await chat(viewer).click();
      await viewer.getByText('Hello from Friend 0',{exact:true}).waitFor();
      await chat(viewer).click();
      async function propose() {
        if (kind === 'callbreak') return api(root + '/settings', users[0], { ...body, weak_hand_enabled: false });
        if (kind === 'marriage') return api(root + '/marriage-settings', users[0], { ...body, scoring: { ...initial.marriage_scoring, seen_payment: 7 } });
        return api(root + '/flush-settings', users[0], { ...body, rules_revision: 0, rules: { ...initial.flush_settings.rules, initial_blind_bet: 7 } });
      }
      const proposal=(await propose()).rule_proposal;
      assert.equal(proposal.status,'ACCEPTED');
      for(const user of users.slice(1)){
        const current=await api(root,user);
        assert.equal(current.rule_proposal.id,proposal.id);
        assert.equal(current.rule_proposal.can_vote,false);
      }
      const current = await api(root, users[0]);
      await api(root + '/start', users[0], { ...body, rules_revision: current.flush_settings?.rules_revision ?? 0 });
      await player.waitForFunction(()=>document.querySelector('[aria-label="Room chat"]')?.getAttribute('aria-disabled')==='true');
      await chat(viewer).click();
      await viewer.getByRole('textbox',{name:'Room chat',exact:true}).fill('Still watching');
      await viewer.getByRole('button',{name:'Send chat message',exact:true}).click();
      await viewer.getByText('Still watching',{exact:true}).waitFor();
      await chat(viewer).click();
      assert.deepEqual(errors, []);
      for (const context of contexts) await context.close();
      console.log(`${kind}: room chat, spectator access and immediate creator configuration passed`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
