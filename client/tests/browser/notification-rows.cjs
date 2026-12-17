// Exercise mixed invitations and ordinary activity without contacting a live account.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const site=process.env.TEST_WEB_URL||'http://127.0.0.1:8160';
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  for(const width of [320,390,1280]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
   page.setDefaultTimeout(6000);
   await page.addInitScript(site=>{
    localStorage.setItem('bhidne.language','en');
    sessionStorage.setItem('bhidne.session.v1:'+site,JSON.stringify({session:{user_id:'u0',token:'fixture'}}));
   },site);
   const actor={user_id:'u1',display_name:'Sita'};
   const invite={room_id:'room',room_name:'Friday cards',inviter:actor,inviter_id:'u1'};
   const data={
    '/auth/me':{user_id:'u0',display_name:'Asha'},'/me/profile':{user_id:'u0',display_name:'Asha'},
    '/me/community-rules':{accepted:true,version:'2026-10-01',muted_until:null},
    '/friends':{friends:[],incoming:[actor],outgoing:[],online_friend_ids:[]},
    '/room-invitations':[{...invite,id:'room-invite'}],
    '/test-games/invitations':[{...invite,id:'game-invite',match_id:'match',table_name:'Cards',game_type:'callbreak',seated:2,capacity:4,seat_available:true}],
    '/notifications':[{id:'chat',kind:'chat',read:false,actor,created_at:Date.now(),payload:{scope:'direct'}}],
    '/distributed/public-play':{status:'idle',waiting:{}},
   };
   await page.route(site+'/**',route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/'||p.startsWith('/assets/')||p.startsWith('/_expo/')||p==='/favicon.ico')return route.continue();
    return route.fulfill({json:data[p]??[]});
   });
   await page.goto(site);
   const button=name=>page.getByRole('button',{name,exact:true});
   await button('Notifications, 4 unread').click();
   await button('Open room').waitFor();
   await page.evaluate(()=>document.fonts.ready);
   await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
   for(const label of ['Open room','Open table','Accept','Decline']){
    const buttons=button(label);
    assert.equal(await buttons.count(),label==='Decline'?3:1);
    for(const b of await buttons.all()){
     assert.equal(await b.innerText(),label);
     assert.equal(await b.locator('svg').count(),0);
     const box=await b.boundingBox();
     assert.ok(box.x>=0 && box.x+box.width<=width && box.height>=44);
    }
   }
   for(const label of ['Friends','Chat'])assert.equal(await button(label).locator('svg path[d^="M5 12h14"]').count(),1);
   if(process.env.SCREENSHOT_DIR)await page.screenshot({path:process.env.SCREENSHOT_DIR+'/notification-rows-'+width+'.png'});
   const decline=page.waitForRequest(r=>r.url().endsWith('/room-invitations/room-invite/decline'));
   await button('Decline').first().click();await decline;
   await button('Open room').waitFor({state:'hidden'});
   await page.close();console.log('PASS notification rows',width);
  }
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
