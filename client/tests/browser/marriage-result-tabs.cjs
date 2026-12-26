const checkOutline = require('./helpers/check-outline.cjs');
// Engine-generated completion, isolated HTTP snapshots, no live game/account writes.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {fixture}=require('./game-stats.cjs');
const root=path.resolve(__dirname,'../../..');
const raw=JSON.parse(execFileSync(process.env.TEST_PYTHON||path.join(root,'.venv/bin/python'),['-c',`
import json,runpy
from dataclasses import asdict
from marriage import DrawSource
ns=runpy.run_path('tests/marriage/test_normal_completion.py')
g=ns['normal_round'](count=4,wild=True)
g.draw_card('0',DrawSource.STOCK)
g.show_initial_melds('0',ns['INITIAL'])
before=asdict(g.get_player_view('0'))
g.finish('0')
print(json.dumps({'before':before,'after':asdict(g.get_player_view('0'))}))
`],{cwd:root,encoding:'utf8'}));
function ids(value){if(Array.isArray(value))return value.map(ids);if(!value||typeof value!=='object')return value;return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,['player_id','current_player_id','winner'].includes(k)&&v!==null?String(Number(v)+1):ids(v)]));}
const views=ids(raw),out=process.env.SCREENSHOT_DIR||'/private/tmp/bhidne-marriage-results';fs.mkdirSync(out,{recursive:true});
function apply(s,view,finished){s.status=finished?'finished':'playing';s.marriage={public:view.public,private:{player_id:view.player_id,hand:view.hand,actions:view.actions,maal:view.maal},moves:[]};s.game.finished=finished;s.game.revision=view.public.revision;s.game.phase=finished?'FINISHED':'MUST_DISCARD';s.game.turn.player_id=1;}
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 for(const width of [390,320,1280]){
  const f=await fixture(browser,'marriage',4,width,false,s=>apply(s,views.before,false)),{page}=f;
  const see=page.getByTestId('marriage-see-maal-step');if(await see.isVisible()){await page.getByTestId('marriage-see-maal-card').click();await see.getByRole('button',{name:'Continue',exact:true}).click();}
  const expanded=page.getByTestId('hand-attention-expanded');if(await expanded.isVisible())await expanded.click();await page.waitForTimeout(150);
  const before=await page.getByTestId('marriage-player-grid').boundingBox();
  f.change(s=>apply(s,views.after,true));await page.getByTestId('marriage-game-result').waitFor();
  assert.equal(await page.getByTestId('marriage-player-grid').count(),1);
  assert.equal(await page.getByRole('button',{name:'View winning hand',exact:true}).count(),0);
  assert.equal(await page.getByTestId('marriage-announcement').count(),0);
  const after=await page.getByTestId('marriage-player-grid').boundingBox();
  assert.ok(Math.abs(before.height-after.height)<=2,`table height changed ${before.height} -> ${after.height}`);
  await page.screenshot({path:`${out}/finished-table-${width}.png`});await page.getByTestId('marriage-game-result').click();
  const panel=page.getByTestId('marriage-details');await panel.getByRole('tab',{name:'Game results',exact:true}).waitFor();
  assert.equal(await panel.getByRole('tab').count(),2);
  const grid=await panel.getByRole('tablist').boundingBox();
  for(const tab of await panel.getByRole('tab').all()){const box=await tab.boundingBox();assert.ok(box.x>=grid.x-1 && box.x+box.width<=grid.x+grid.width+1);}
  assert.equal(await panel.getByRole('tablist').evaluate(node=>getComputedStyle(node).flexWrap),'wrap');
  await page.getByTestId('marriage-result-maal').waitFor();
  assert.equal(await panel.locator('[aria-label^="tiplu:"]').count(),1);
  assert.equal(await panel.locator('[aria-label^="jhiplu:"], [aria-label^="poplu:"]').count(),0);
  for(const label of ['Maal','Sequences','Final winning combination'])assert.equal(await panel.getByText(label,{exact:true}).count(),1);
  const content=panel.getByTestId('marriage-result-content');
  assert.equal(await content.locator('[aria-label="2♣"]').count(),1);
  assert.equal(await content.locator('[aria-label="2♠"]').count(),1);
  await page.screenshot({path:`${out}/game-results-${width}.png`});
  await panel.getByText('Final winning combination',{exact:true}).evaluate(node=>node.scrollIntoView({block:'start'}));await page.screenshot({path:`${out}/winning-combination-${width}.png`});
  await panel.getByRole('tab',{name:'Points',exact:true}).click();await page.getByTestId('marriage-points').waitFor();
  await checkOutline(panel.getByTestId('result-table-outline'));
  const table=panel.getByTestId('round-results-table'),scores=views.after.public.scores;
  const signed=n=>n>0?'+'+n:String(n);
  await table.getByText('Total maal '+scores.total_maal,{exact:true}).waitFor();
  assert.equal(await table.getByText('Maal breakdown').count(),0);
  await page.screenshot({path:`${out}/points-${width}.png`});
  for(const score of scores.players){
    const id=score.player_id,row=table.getByTestId('result-player-'+id);
    assert.equal(await row.getByTestId('result-maal-'+id).innerText(),String(score.maal_points));
    assert.equal(await row.getByTestId('result-points-'+id).innerText(),signed(score.net_points));
    assert.ok((await row.innerText()).includes(score.has_seen_maal?'Seen':'Unseen'));
    assert.ok(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await row.click();
    const detail=table.getByTestId('result-breakdown-'+id);
    await detail.getByText('Maal breakdown',{exact:true}).waitFor();
    assert.equal(await row.getAttribute('aria-expanded'),'true');
    for(const n of [score.maal_net,score.winner_payment,score.net_points])
      assert.ok(await detail.getByText(signed(n),{exact:true}).count());
    if(id===scores.winner){
      const payments=scores.players.filter(p=>p.player_id!==id).map(p=>Math.abs(p.winner_payment));
      await detail.getByText('From losers ('+payments.join(' + ')+')',{exact:true}).waitFor();
      await page.screenshot({path:`${out}/maal-breakdown-${width}.png`});
    }
    const hand=detail.getByTestId('result-hand-'+id);
    await hand.getByText('Final hand',{exact:true}).waitFor();
    const cards=views.after.public.final_hands.find(p=>p.player_id===id).cards;
    const expected=cards.map(card=>card.card_type==='man'?'Joker':({11:'J',12:'Q',13:'K',14:'A'}[card.rank]||card.rank)+({S:'♠',H:'♥',C:'♣',D:'♦'}[card.suit]));
    const actual=await hand.locator('[aria-label]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
    assert.deepEqual(actual.sort(),expected.sort());
    if(id===scores.winner)await hand.getByText('Sequences',{exact:true}).waitFor();
    await hand.evaluate(node=>node.scrollIntoView({block:'start'}));
    await page.screenshot({path:`${out}/player-${id}-${width}.png`});
    await row.click();
    assert.equal(await detail.count(),0);
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.writes,[]);await f.context.close();console.log(`PASS results ${width}: stable table, labeled Maal, two tabs, scores and all final hands`);
 }
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
