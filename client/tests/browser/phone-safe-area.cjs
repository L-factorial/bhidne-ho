// Local exported app with synthetic safe-area measurements and isolated game snapshots.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {fixture} = require('./game-stats.cjs');
const site = process.env.TEST_WEB_URL;
assert.ok(['localhost','127.0.0.1'].includes(new URL(site).hostname));

async function phone(browser,width,height,top,bottom) {
  const context = await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:true});
  await context.addInitScript(({top,bottom})=>{
    const computed = window.getComputedStyle.bind(window);
    window.getComputedStyle = (node,...args) => {
      const style = computed(node,...args);
      if (!node.style?.paddingTop.includes('safe-area-inset-top')) return style;
      return {paddingTop:top+'px',paddingBottom:bottom+'px',paddingLeft:'0px',paddingRight:'0px'};
    };
  },{top,bottom});
  return context;
}

async function publicTable(context) {
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  await page.addInitScript(()=>sessionStorage.setItem('bhidne.session.v1:'+location.origin,
    JSON.stringify({session:{user_id:'u0',token:'fixture'}})));
  const match='a'.repeat(32);
  const table={match,me:'1',rounds:[],card:4,carry:0,hand:Array.from({length:15},(_,i)=>i+1),
    bid:null,seated:true,host:false,finished:false,games:0,remaining_ms:60000,public_misses:1,
    players:['1','2','3','4','5'].map(id=>({id,name:'Seat '+id,points:0,total:0,last:0,
      bot:false,winner:false,locked:false,avatar:null}))};
  await page.route('**/*',route=>{
    const url=new URL(route.request().url()),p=url.pathname;
    if(url.origin!==site)return route.abort();
    if(p==='/'||p.startsWith('/assets/')||p.startsWith('/_expo/'))return route.continue();
    if(p==='/distributed/public-play')return route.fulfill({json:{status:'playing',match_id:match,game:'hatterika',hatterika:table}});
    if(p==='/me/community-rules')return route.fulfill({json:{accepted:true,version:'2026-10-01'}});
    if(p==='/auth/me'||p==='/me/profile')return route.fulfill({json:{user_id:'u0',display_name:'Sam'}});
    if(p==='/friends')return route.fulfill({json:{friends:[],incoming:[],outgoing:[],online_friend_ids:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto(site);
  await page.getByTestId('find-players').tap();
  return page;
}

(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try {
  for(const [width,height,top,bottom] of [[390,844,47,34],[402,874,62,34],[440,956,62,34]]){
   for(const kind of ['callbreak','marriage','flush','hatterika']){
    const context=await phone(browser,width,height,top,bottom);
    const page=kind==='hatterika'?await publicTable(context):
      (await fixture({newContext:async()=>context},kind,4,width)).page;
    const id=name=>page.getByTestId(name);
    const check=async locator=>{
      await locator.waitFor();
      const b=await locator.boundingBox();
      assert.ok(b && b.x>=-1 && b.x+b.width<=width+1 && b.y>=top-1 && b.y+b.height<=height-bottom+1,
        kind+' '+width+' '+locator+' '+JSON.stringify(b));
    };
    if(kind==='hatterika')await check(page.getByText(/Missed 1 of 3/));
    else {
      await check(id('game-stats-toggle'));
      const bar=await id('game-summary-toolbar').boundingBox();
      assert.ok(bar.x<2,kind+' stats header should align with the table');
      await id('game-stats-toggle').tap();
    }
    await check(id('hand-attention-collapsed'));
    await id('hand-attention-collapsed').tap();
    await id('hand-attention-expanded').waitFor();
    await page.waitForTimeout(250); // drawer opening animation
    await check(id('hand-attention-expanded'));
    if(kind==='callbreak')await check(id('callbreak-hand-footer'));
    if(kind==='flush')assert.ok(await id('flush-pot').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(kind==='hatterika'){
      await id('hatterika-card-15').tap();
      await check(page.getByText('Lock bid 15',{exact:true}));
    }
    if(process.env.SCREENSHOT_DIR)await page.screenshot({path:process.env.SCREENSHOT_DIR+'/'+kind+'-'+width+'.png'});
    await context.close();
    console.log('PASS',kind,width);
   }
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
