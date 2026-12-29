import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {ApiError} from '../src/multiplayer/apiResponse.ts';

const source=fs.readFileSync(new URL('../src/multiplayer/usePublicPlay.ts',import.meta.url),'utf8');
const code=ts.transpile(source,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const move={match_id:'match',command_id:'bid-1',command:'BID'};
function fixture(replies){
  const requests=[],states=[],refs=[],exports={};
  const api={ApiError,async sharedRequest(path){
    requests.push(path);
    const reply=replies.shift();
    if(reply instanceof Error)throw reply;
    return {status:'playing',match_id:'match',...reply};
  }};
  let i,j;
  const react={useCallback:f=>f,useEffect:()=>{},useRef:value=>refs[j++]??={current:value},
    useState:value=>{const slot=i++;if(!(slot in states))states[slot]=value;return [states[slot],v=>states[slot]=v];}};
  vm.runInNewContext(code,{exports,AbortController,require:name=>name==='react'?react:name==='./api'?api:{useVisibleActivity:()=>true}});
  return {requests,render(){i=j=0;return exports.usePublicPlay({token:'session'},true);}};
}
test('lost public move checks the exact receipt and never repeats the move',async()=>{
  const f=fixture([Error('reply lost'),Error('offline'),{action_confirmed:false},{action_confirmed:true},{}]);
  await f.render().send('action',move);
  assert.equal(f.render().error,true);
  await f.render().send();
  assert.equal(f.render().rejected,true);
  await f.render().send();
  assert.equal(f.render().rejected,false);
  assert.equal(f.render().error,false);
  await f.render().send();
  const path='/distributed/public-play';
  assert.deepEqual(f.requests,[path+'/action',...Array(3).fill(path+'?check_command=bid-1'),path]);
});
test('server errors reconcile but definitive move rejections remain visible',async()=>{
  const f=fixture([new ApiError(503,'timeout'),{action_confirmed:true},new ApiError(409,'invalid')]);
  await f.render().send('action',move);
  assert.equal(f.render().rejected,false);
  await f.render().send('action',{...move,command_id:'another'});
  assert.equal(f.render().rejected,true);
  assert.equal(f.requests.length,3);
});
test('an accept error belongs only to the original offer',async()=>{
 for(const next of [{status:'offered',offer_id:'new'},{status:'cooldown'},{status:'queued'}]){
  const f=fixture([Error('lost'),{status:'offered',offer_id:'old'},next]);
  await f.render().send('accept',{id:'old'});
  assert.equal(f.render().rejected,true);
  await f.render().send();
  assert.equal(f.render().rejected,false);
 }
});
test('immediate reconciliation with a new offer cannot resurrect a stale error',async()=>{
 const f=fixture([Error('lost'),{status:'offered',offer_id:'new'}]);
 await f.render().send('accept',{id:'old'});
 assert.equal(f.render().rejected,false);
});
test('terminal snapshots retire uncertain and definitive move failures',async()=>{
 for(const status of ['finished','abandoned']){
  for(const definitive of [true,false]){
   const f=fixture([...(definitive?[new ApiError(409,'invalid')]:[Error('lost'),{action_confirmed:false}]),
      {status,action_confirmed:false},{status}]);
   await f.render().send('action',move);
   assert.equal(f.render().rejected,true);
   await f.render().send();
   assert.equal(f.render().rejected,false);
   await f.render().send();
   assert.equal(f.requests.at(-1),'/distributed/public-play');
  }
 }
});
