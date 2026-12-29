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
      JSON.stringify({session:{user_id:sessionStorage.getItem('test-account') || 'u0',token:'fixture'}})));
    let account = 'u0';
    let state = {status:'idle',waiting:{},seated_elsewhere:true}, failure;
    const requests = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (url.origin !== site) return route.abort();
      if (path==='/' || path.startsWith('/assets/') || path.startsWith('/_expo/')) return route.continue();
      if (path === '/distributed/public-play/join') {
        const body = route.request().postDataJSON();
        requests.push(body);
        if (failure === 'lost' || !failure) {
          state = {status:'queued', game:body.game, nickname:body.nickname, position:1, seconds:600, request_id:body.id};
          return failure ? route.abort() : route.fulfill({json:state});
        }
        if (failure === 'offline') return route.abort();
        return route.fulfill({status:failure, json:{detail:'fixture'}});
      }
      if (path === '/distributed/public-play/accept') {
        state={...state,status:'confirmed',confirmed:1};
        return route.abort();
      }
      if (path === '/distributed/public-play/leave') {
        state = {status:'idle', waiting:{}};
        if(failure==='lost')return route.abort();
        return route.fulfill({json:state});
      }
      if (path === '/distributed/public-play') return failure === 'offline' ? route.abort() : route.fulfill({json:state});
      if (path === '/me/community-rules') return route.fulfill({json:{accepted:true,version:'2026-10-01'}});
      if (path === '/me/profile' || path === '/auth/me') return route.fulfill({json:{user_id:account,display_name:'Sita'}});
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
    const input = modal.getByRole('textbox');
    const limit = 'A'.repeat(20);
    await input.click();
    // Wait for the delayed selectTextOnFocus before testing a typed character at the end.
    await page.waitForFunction(()=>{const el=document.activeElement;return el?.value?.length &&
      el.selectionStart===0 && el.selectionEnd===el.value.length;});
    await input.fill(limit);
    await input.press('End');
    await input.pressSequentially('B');
    assert.equal(await input.inputValue(), limit);
    await input.fill('');
    await page.keyboard.insertText(limit + 'extra');
    assert.equal(await input.inputValue(), limit);
    await input.fill('Amber Otter 67');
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
    const leave = () => page.getByRole('button',{name:'Leave queue'}).click();
    const open = game => page.getByTestId('public-'+game).getByRole('button').click();
    await leave();
    await page.getByTestId('public-callbreak').waitFor();
    assert.equal(await page.getByText(/Couldn’t complete that action/).count(),0);
    await open('callbreak');
    assert.equal(await input.inputValue(),'Amber Otter 67');
    await input.fill('Custom Name');
    failure = 422;
    await join.click();
    await modal.getByText(/different nickname/).waitFor();
    await modal.getByRole('button',{name:'Cancel'}).click();
    await open('marriage');
    assert.equal(await input.inputValue(),'Amber Otter 67');
    failure = undefined;
    await input.fill('Himal Blue');
    await join.click();
    await page.getByText('Playing as Himal Blue').waitFor();
    state={...state,status:'offered',offer_id:'new-offer',size:2,seconds:30};
    await page.getByRole('button',{name:'I’m ready'}).click();
    await page.getByText('Waiting for confirmations',{exact:true}).waitFor();
    assert.equal(await page.getByText(/Couldn’t complete that action/).count(),0);
    state={...state,status:'starting',can_cancel_start:true};
    await page.getByText(/Starting/i).first().waitFor();
    await leave();
    await page.reload();
    await page.getByTestId('find-players').click();
    await open('hatterika');
    assert.equal(await input.inputValue(),'Himal Blue');
    await modal.getByRole('button',{name:'Suggest another name'}).click();
    assert.notEqual(await input.inputValue(),'Himal Blue');
    account = 'u1';
    await page.evaluate(id => sessionStorage.setItem('test-account',id), account);
    await page.reload();
    await page.getByTestId('find-players').click();
    await open('marriage');
    assert.notEqual(await input.inputValue(),'Himal Blue');
    console.log('PASS join recovery, editable nickname, reload and account isolation');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
