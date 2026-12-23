// Only local HTTP fixtures. Never joins a real public queue.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL;
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => sessionStorage.setItem('bhidne.session.v1:'+location.origin,
      JSON.stringify({session:{user_id:'u0',token:'fixture'}})));
    let state = {status:'idle',waiting:{},seated_elsewhere:true}, failure;
    const requests = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (url.origin !== site) return route.abort();
      if (path==='/' || path.startsWith('/assets/') || path.startsWith('/_expo/')) return route.continue();
      if (path === '/distributed/public-play/join') {
        const body = route.request().postDataJSON();
        requests.push(body);
        if (failure === 'lost') {
          state = {status:'queued', game:body.game, nickname:body.nickname, position:1, seconds:600, request_id:body.id};
          return route.abort();
        }
        if (failure === 'offline') return route.abort();
        return route.fulfill({status:failure, json:{detail:'fixture'}});
      }
      if (path === '/distributed/public-play') return failure === 'offline' ? route.abort() : route.fulfill({json:state});
      if (path === '/me/community-rules') return route.fulfill({json:{accepted:true,version:'2026-10-01'}});
      if (path === '/me/profile' || path === '/auth/me') return route.fulfill({json:{user_id:'u0',display_name:'Sita'}});
      if (path === '/friends') return route.fulfill({json:{friends:[],incoming:[],outgoing:[],online_friend_ids:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto(site);
    await page.getByTestId('find-players').click();
    await page.getByText(/Leave your current table or end the game/).waitFor();
    for (const game of ['callbreak','marriage','hatterika'])
      assert.ok(await page.getByTestId('public-'+game).getByRole('button').isDisabled());
    assert.equal(requests.length,0);
    state.seated_elsewhere = false;
    await page.getByTestId('public-hatterika').getByRole('button').click({timeout:10000});
    const modal = page.getByTestId('public-nickname');
    await modal.getByRole('textbox').fill('Amber Otter 67');
    const join = modal.getByRole('button',{name:'Join queue'});
    for (const [status, message] of [[409,/still seated/],[401,/sign in again/],[403,/account can’t join/],
      [422,/different nickname/],[503,/try again in a moment/],['offline',/Check your connection/]]) {
      failure = status;
      await join.click();
      await modal.getByText(message).waitFor();
    }
    failure = 'lost';
    await join.click();
    await page.getByText('Playing as Amber Otter 67').waitFor();
    assert.equal(await modal.count(),0);
    assert.equal(requests.length,7);
    assert.equal(requests[0].game,'hatterika');
    assert.equal(requests[6].id,requests[5].id);
    console.log('PASS Hatterika join feedback and recovery without duplicate posts');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
