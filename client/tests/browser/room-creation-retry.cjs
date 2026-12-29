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
    const username = 'room'+Date.now();
    const signup = await page.request.post(site+'/auth/signup',{data:{
      username,email:username+'@example.test',display_name:'Maya',
      community_rules_version:'2026-10-01',password:'local-test-password-42',
    }});
    assert.equal(signup.status(),201);
    await page.addInitScript(session=>sessionStorage.setItem('bhidne.session.v1:'+location.origin,
      JSON.stringify({session})),await signup.json());
    const rooms=[], tables=[], errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/distributed/rooms',route=>{
      if(route.request().method()==='POST')rooms.push(route.request().postDataJSON());
      return route.continue();
    });
    await page.route('**/distributed/commands',async route=>{
      const data=route.request().postDataJSON();
      if(data.body.command!=='create-table')return route.continue();
      tables.push(data);
      if(tables.length===1){
        const {command_id}=data.body, lane_id=crypto.randomUUID();
        return route.fulfill({json:{command_id,lane_id,sequence:1,status:'rejected',
          status_reference:{command_id,lane_id},outcome:{command_id,status:'rejected',detail:'Table unavailable.'}}});
      }
      if(tables.length===2){
        const accepted=await route.fetch();
        assert.ok(accepted.ok());
        return route.abort('failed');
      }
      return route.continue();
    });
    await page.goto(site+'/index.html');
    await button('Continue to app').click({timeout:2500}).catch(()=>{});
    await page.getByTestId('play-with-friends').tap();
    await button('Create game table').tap();
    const sheet=page.getByTestId('create-game-table');
    await sheet.getByRole('tab',{name:'Hatterika!'}).tap();
    await button('Select room').tap();
    await button('Create in a new room').tap();
    await page.getByLabel('New room name').fill('Concept');
    await button('Create room and game').tap();
    await sheet.getByRole('alert').waitFor();
    assert.equal(await sheet.getByTestId('create-room-dropdown').count(),0);
    assert.ok(await button('Select room').getByText('Concept',{exact:true}).isVisible());
    await button('Create game').tap();
    await page.getByTestId('hatterika-board').waitFor();
    assert.deepEqual(rooms.map(r=>r.name),['Concept']);
    assert.equal(tables[1].target.room_id,tables[0].target.room_id);
    assert.notEqual(tables[1].body.command_id,tables[0].body.command_id);
    for(const retry of tables.slice(2))assert.deepEqual(retry,tables[1]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
