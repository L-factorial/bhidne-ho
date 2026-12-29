// Distributed-original web export served beside a disposable local gateway.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL;
assert.ok(['localhost','127.0.0.1'].includes(new URL(site).hostname));
const button = (page, name) => page.getByRole('button', {name, exact:true}).last();

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const pages = [], errors = [];
  async function player(name) {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    pages.push(page);
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    const username = name + Date.now();
    const response = await page.request.post(site+'/auth/signup', {data:{
      username, email:username+'@example.test', display_name:name,
      community_rules_version:'2026-10-01', password:'local-test-password-42',
    }});
    assert.equal(response.status(),201);
    const session = await response.json();
    await page.addInitScript(session => sessionStorage.setItem('bhidne.session.v1:'+location.origin,JSON.stringify({session})),session);
    return {page, session};
  }
  async function openBoard(page,button,board){
    await page.evaluate(()=>{
      document.addEventListener('click',()=>{window.clickedAt=performance.now();},{capture:true,once:true});
    });
    await button.click();
    const shown=await page.waitForFunction(id=>{
      const node=document.querySelector('[data-testid="'+id+'"]');
      if(node && node.getClientRects().length && window.clickedAt)return Math.round(performance.now()-window.clickedAt);
    },board);
    return shown.jsonValue();
  }
  async function mobileLatency(page){
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:100,downloadThroughput:-1,uploadThroughput:-1});
  }
  async function connect(host,other){
    const [user_low,user_high]=[host,other].map(s=>s.session.user_id.slice(5)).sort();
    for(const [user,command] of [[host,'request-friend'],[other,'accept-friend']]){
      const headers={Authorization:'Bearer '+user.session.token};
      const response=await user.page.request.post(site+'/distributed/commands',{headers,data:{
        target:{kind:'conversation',user_low,user_high},body:{command_id:crypto.randomUUID(),command,payload:{}}
      }});
      let receipt=await response.json();
      for(let i=0;i<60 && receipt.status==='pending';i++){
        await user.page.waitForTimeout(100);
        receipt=await (await user.page.request.get(site+'/distributed/commands/'+receipt.lane_id+'/'+receipt.command_id,{headers})).json();
      }
      assert.equal(receipt.status,'accepted');
    }
  }
  async function lobby(page) {
    await page.goto(site+'/index.html');
    await button(page, "Continue to app").click({timeout:3000}).catch(()=>{});
    await page.getByTestId('play-with-friends').click();
  }
  try {
    for(const game of ['Hatterika!','Call Break','Marriage','Flush']){
      const board=game==='Hatterika!'?'hatterika-board':'waiting-hand-area';
      console.log('Testing',game);
      const host=await player('Maya'),{page}=host;
      const newcomer=await player('Lila');
      await connect(host,newcomer);
      const friend = await player('Ravi');
      await lobby(page);
      await button(page,'Create game table').click();
      const sheet = page.getByTestId('create-game-table');
      await sheet.getByRole('tab',{name:game,exact:true}).click();
      await mobileLatency(page);
      const creation=[];
      page.on('request',r=>{
        const path=new URL(r.url()).pathname;
        if(path.endsWith('/game'))creation.push('view');
        if(path==='/distributed/commands' && r.method()==='POST')creation.push(r.postDataJSON().body.command);
      });
      console.log('Host ms',await openBoard(page,button(sheet,'Create game'),board),creation);
      assert.equal(creation[0],'create-table');
      assert.equal(creation.filter(c=>c==='create-table').length,1);
      const popover = page.getByTestId('seat-invite-popover');
      await page.getByTestId(/^invite-seat-[0-9]+$/).first().click();
      await page.getByTestId('seat-invite-input').fill(friend.session.user_id);
      const recipient = page.getByTestId('seat-invite-player-' + friend.session.user_id);
      await recipient.waitFor();
      await recipient.click();
      await popover.waitFor({state:'hidden'});
      await lobby(friend.page);

      const join=friend.page.getByRole('button',{name:/^Join · /});
      await join.waitFor();
      await mobileLatency(friend.page);
      const commands=[];
      const dropped=new Set(), original=new Map();
      if(process.env.DROP_JOIN_REPLIES==='1'){
        await friend.page.route('**/distributed/commands',async route=>{
          const request=route.request().postDataJSON();
          const name=request.body.command;
          if(!['answer-table-invitation','join-seat'].includes(name))return route.continue();
          if(original.has(name)){
            assert.deepEqual(request,original.get(name));
            return route.continue();
          }
          original.set(name,request);
          const reply=await route.fetch();
          assert.ok(reply.ok());
          dropped.add(name);
          return route.abort('failed');
        });
      }
      let reads=0;
      friend.page.on('request',r=>{
        const path=new URL(r.url()).pathname;
        if(path.endsWith('/game')&&!commands.includes('join-seat'))reads++;
        if(path==='/distributed/commands' && r.method()==='POST')commands.push(r.postDataJSON().body.command);
      });
      console.log('Join ms',await openBoard(friend.page,join,board),'game reads before seat',reads,commands);
      const expected=['answer-table-invitation','join-seat'];
      if(process.env.DROP_JOIN_REPLIES==='1'){
        assert.deepEqual([...dropped],expected);
        assert.deepEqual([...new Set(commands)],expected);
        assert.equal(await friend.page.getByText(/Taking you to your game table/).count(),0);
      }else assert.deepEqual(commands,expected);
      assert.equal(reads,0);
      await lobby(friend.page);
      const back=friend.page.getByRole('button',{name:/^Return to table · /i});
      await back.waitFor();
      if(game==='Call Break' && process.env.TEST_SLOW_ENTRY==='1'){
        const pattern='**/distributed/ui/rooms/*/game*';
        await friend.page.route(pattern,route=>route.abort('failed'));
        await back.click();
        const transfer=friend.page.getByTestId('table-transfer');
        await transfer.getByRole('button',{name:'Back to lobby'}).click();
        await transfer.waitFor({state:'hidden'});
        await friend.page.unroute(pattern);
        await back.waitFor();
        assert.deepEqual([...new Set(commands)],expected);
        console.log('PASS interrupted return can go back to the lobby without another seat command');
      }
      commands.length=0;reads=0;
      console.log('Return ms',await openBoard(friend.page,back,board),'game reads',reads,commands);
      assert.deepEqual(commands,[]);
      await lobby(newcomer.page);
      const first=newcomer.page.getByRole('button',{name:/^Join · /});
      await first.waitFor();
      await mobileLatency(newcomer.page);
      const firstStart=Date.now(),entry=[],timing=[];
      newcomer.page.on('response',r=>{
        if(r.url().includes('/distributed/commands'))timing.push(['reply',Date.now()-firstStart,r.status()]);
      });
      newcomer.page.on('request',r=>{
        const path=new URL(r.url()).pathname;
        if(path.endsWith('/game')&&!entry.includes('join-seat'))entry.push('view');
        if(path==='/distributed/commands'&&r.method()==='POST'){entry.push(r.postDataJSON().body.command);timing.push([entry.at(-1),Date.now()-firstStart]);}
      });
      console.log('First friend join ms',await openBoard(newcomer.page,first,board),timing);
      assert.deepEqual(entry,['enter-room','join-seat']);
      await newcomer.page.close();
      await friend.page.close();
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } catch(error){
    for(const page of pages)if(!page.isClosed())console.error((await page.locator('body').innerText()).slice(-400));
    throw error;
  } finally {await browser.close()}
})();
