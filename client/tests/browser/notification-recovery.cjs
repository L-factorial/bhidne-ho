// Run against a disposable distributed-original web export and local gateway.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const site = process.env.TEST_WEB_URL;
assert.ok(['localhost','127.0.0.1'].includes(new URL(site).hostname));

(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    page.setDefaultTimeout(15000);
    const button = name=>page.getByRole('button',{name,exact:true}).last();
    async function signup(){
      const username='notice'+Date.now();
      const response=await page.request.post(site+'/auth/signup',{data:{
        username,email:username+'@example.test',display_name:username,
        community_rules_version:'2026-10-01',password:'local-test-password-42',
      }});
      assert.equal(response.status(),201);
      return response.json();
    }
    const me=await signup();
    async function connection(pending=false){
      const other=await signup();
      const [user_low,user_high]=[me,other].map(s=>s.user_id.slice(5)).sort();
      const send=async(session,command)=>{
        const result=await page.request.post(site+'/distributed/commands',{
          headers:{Authorization:'Bearer '+session.token},
          data:{target:{kind:'conversation',user_low,user_high},body:{command_id:crypto.randomUUID(),command,payload:{}}},
        });
        assert.ok(result.ok(),await result.text());
        let receipt=await result.json();
        for(let i=0;i<50 && receipt.status==='pending';i++){
          await page.waitForTimeout(100);
          receipt=await (await page.request.get(site+'/distributed/commands/'+receipt.lane_id+'/'+receipt.command_id,
            {headers:{Authorization:'Bearer '+session.token}})).json();
        }
        assert.equal(receipt.status,'accepted');
      };
      if(pending)return send(other,'request-friend');
      await send(me,'request-friend');
      await send(other,'accept-friend');
    }
    for(let i=0;i<4;i++)await connection();
    await page.addInitScript(session=>sessionStorage.setItem('bhidne.session.v1:'+location.origin,JSON.stringify({session})),me);
    const open=async count=>{
      await page.goto(site+'/index.html');
      await button('Continue to app').click({timeout:1500}).catch(()=>{});
      await button('Notifications, '+count+' unread').tap();
    };
    const accepted=page.getByText(/accepted your connection request/);
    await open(4);
    const confirmed=page.waitForResponse(async r=>r.url().includes('/distributed/commands') && (await r.json()).status==='accepted');
    await accepted.first().tap();
    await confirmed;
    await open(3);
    assert.equal(await accepted.count(),3);
    await page.evaluate(()=>{
      const get=Storage.prototype.getItem;
      window.denied=0;
      Storage.prototype.getItem=function(key){
        if(!window.denied && key.startsWith('distributed-commands:')){window.denied++;throw Error('temporary storage lock');}
        return get.call(this,key);
      };
    });
    await button('Mark all as read').tap();
    await page.getByText('You’re all caught up',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.denied),1);
    await button('Close notifications').tap();
    await button('Notifications').waitFor();
    await connection();
    await connection(true);
    await open(2);
    await button('Clear notifications').tap();
    await accepted.waitFor({state:'hidden'});
    await open(1);
    await button('Accept').waitFor();
    assert.equal(await accepted.count(),0);
    console.log('Notification taps, storage retry, both bulk buttons and pending request persistence passed');
  }finally{await browser.close();}
})();
