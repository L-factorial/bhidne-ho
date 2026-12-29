import test from 'node:test';
import assert from 'node:assert/strict';
import { OriginalDistributedRuntime, originalDistributedOwner } from '../src/multiplayer/OriginalDistributedRuntime.ts';
import { createJournalOwner } from '../src/multiplayer/JournalOwner.ts';
const account={user_id:'alice',token:'secret'}, callbacks={install(){},remove(){},error(){}};
const room='a'.repeat(32);
const input={name:'Room',visibility:'private',invitees:[]};
function store() { const data=new Map();return {read:k=>data.get(k)??null,write:(k,v)=>data.set(k,v)}; }
function runtime(storage,fetcher) {
 const owner=createJournalOwner(storage,account.user_id,()=>{});
 const value=new OriginalDistributedRuntime(owner,'https://host/distributed',account,callbacks,{fetcher});
 return {value,close(){value.close();owner.close();}};
}
test('reload recovers the same creation and retires it only after navigation acknowledges',async()=>{
 const storage=store();let request,submissions=0;
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);submissions++;
  if(!request){request=body;throw Error('response lost');}
  assert.deepEqual(body,request);
  return {ok:true,json:async()=>({command_id:body.command_id,status:'accepted',room_id:room})};
 };
 let r=runtime(storage,fetcher);
 await assert.rejects(r.value.roomActions.create(account,input),/response lost/);r.close();
 r=runtime(storage,fetcher);
 const recovered=await r.value.recoverRoomAction();assert.equal(recovered.roomId,room);
 assert.deepEqual(await r.value.recoverRoomAction(),recovered);
 assert.throws(()=>r.value.roomActions.enter(account,room),/confirmation/);
 r.value.acknowledgeRoomAction(r.value.roomCommandId);r.close();
 r=runtime(storage,fetcher);
 assert.equal(await r.value.recoverRoomAction(),null);assert.equal(submissions,2);r.close();
});
test('unknown outcomes cannot be retired and logout ignores late success',async()=>{
 const storage=store();let finish;
 const r=runtime(storage,async(_url,options)=>new Promise(resolve=>{
  finish=()=>resolve({ok:true,json:async()=>({command_id:JSON.parse(options.body).command_id,status:'accepted',room_id:room})});
 }));
 const pending=r.value.roomActions.create(account,input);
 assert.throws(()=>r.value.acknowledgeRoomAction(r.value.roomCommandId),/not confirmed/);
 await new Promise(resolve=>setImmediate(resolve));
 const rejected=assert.rejects(pending);r.close();finish();await rejected;
 assert.throws(()=>r.value.roomActions.enter(account,room),/closed/);
});
test('logout while acquiring the account lock never installs a stale runtime',async()=>{
 let finish,released=0,created=0;
 const controller=originalDistributedOwner(()=>new Promise(resolve=>finish=resolve));
 const pending=controller.select('alice',()=>{created++;assert.fail('stale runtime installed');});
 controller.close();finish(createJournalOwner(store(),'alice',()=>released++));
 assert.equal(await pending,null);assert.equal(created,0);assert.equal(released,1);
});

test('game creation resumes default-room continuation after restart without duplicating room or table',async()=>{
 const storage=store(),commands=[],rooms=[];
 let loseRoom=true;
 const fetcher=async(url,options)=>{
   const data=JSON.parse(options.body);
   if(url.endsWith('/rooms')){
     rooms.push(data);
     if(loseRoom){loseRoom=false;throw Error('room reply lost');}
     return {ok:true,json:async()=>({command_id:data.command_id,status:'accepted',room_id:room})};
   }
   commands.push(data);
   const command_id=data.body.command_id;
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:commands.length,status:'accepted',status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status:'accepted',...(data.body.command==='create-table'?{match_id:'match',table_id:'table'}:{})}})};
 };
 let r=runtime(storage,fetcher);r.value.root.readGameView=async()=>({status:'empty',table:{current_user:{}},match_id:'match'});
 r.value.connectRequests(async()=>({}));
 const pending=r.value.createGame(null,'Alice-Room',{game_type:'flush',invitees:[],notify_room:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(rooms.length,1);
 const flowId=r.value.creationFlow.id;r.close();
 assert.equal(await pending,null);
 r=runtime(storage,fetcher);r.value.root.readGameView=async()=>({status:'empty',table:{current_user:{}},match_id:'match'});
 r.value.connectRequests(async()=>({}));
 try{
  for(let i=0;i<100&&r.value.creationFlow;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(r.value.creationFlow,null);assert.equal(rooms.length,2);assert.equal(rooms[0].command_id,rooms[1].command_id);
  assert.equal(commands.filter(c=>c.body.command==='create-table').length,1);
  assert.equal(commands[0].body.command_id,flowId);
 }finally{r.close();}
});

test('root workflow blocks duplicate creation and logout ignores late success',async()=>{
 const storage=store();let finish;
 const r=runtime(storage,async(_url,options)=>new Promise(resolve=>{
   finish=()=>{const data=JSON.parse(options.body),id=data.body.command_id;resolve({ok:true,json:async()=>({command_id:id,lane_id:'lane',sequence:1,status:'accepted',status_reference:{command_id:id,lane_id:'lane'},outcome:{command_id:id,status:'accepted'}})});};
 }));
 r.value.root.readGameView=async()=>({status:'empty',table:{current_user:{}},match_id:'match'});
 r.value.connectRequests(async()=>({}));
 const pending=r.value.createGame({room_id:room,name:'Room',members:['alice']},'Alice-Room',{game_type:'flush'});

 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(r.value.creationFlow.room.room_id,room);
  await assert.rejects(r.value.roomActions.create(account,input),/confirmation/);
  assert.throws(()=>r.value.roomActions.enter(account,room),/confirmation/);
 await assert.rejects(r.value.createGame(null,'Another',{game_type:'flush'}),/confirmation/);
 r.close();finish();assert.equal(await pending,null);
});

test('leaving a reserved table clears only its matching creation conflict',()=>{
 const r=runtime(store(),async()=>assert.fail('no network needed'));
 try{
  const feedback=r.value.creationFeedback;
  feedback.set('occupied',{id:'occupied',kind:'table',error:'occupied',context:{room_id:'old-room',match_id:'old-match'}});
  feedback.set('different',{id:'different',kind:'table',error:'other',context:{room_id:'old-room',match_id:'new-match'}});
  feedback.set('limit',{id:'limit',kind:'room',error:'room limit'});
  r.value.clearSeatConflict('old-room','old-match');
  assert.deepEqual([...feedback.keys()],['different','limit']);
 }finally{r.close();}
});

test('a stalled reservation departure stops waiting and passes cancellation to the request',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const r=runtime(store(),async()=>{throw Error('unexpected fetch');});
 let captured;
 r.value.api={request:async(_path,_account,_body,signal)=>{captured=signal;return new Promise(()=>{});},close(){}};
 const pending=r.value.leaveReservedTable('previous-room','previous-match');
 const rejected=assert.rejects(pending,/Waiting for confirmation/);
 assert.equal(captured.aborted,false);
 t.mock.timers.tick(30000);
 await rejected;
 assert.equal(captured.aborted,true);
 r.close();
});

test('lost unnamed Hatterika table response retries once with the original room and command',async()=>{
 const rooms=[],tables=[],progress=[];
 const r=runtime(store(),async(url,options)=>{
   const data=JSON.parse(options.body);
   if(url.endsWith('/rooms')){
     rooms.push(data);
     return {ok:true,json:async()=>({command_id:data.command_id,status:'accepted',room_id:room})};
   }
   tables.push(data);
   if(tables.length===1)throw Error('lost table response');
   const command_id=data.body.command_id;
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status:'accepted',
     status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status:'accepted',match_id:'match',table_id:'table'}})};
 });
 try {
   r.value.root.readGameView=async()=>({status:'waiting',match_id:'match'});
   r.value.connectRequests(async()=>({}));
   r.value.api.recover(()=>{});
   const result=await r.value.createGame(null,'Concept',{game_type:'hatterika',notify_room:true},
     (created,retrying)=>progress.push([created?.room_id,retrying]));
   assert.deepEqual(progress,[[room,false],[room,true]]);
   assert.equal(result.room.room_id,room);
   assert.equal(result.matchId,'match');
   assert.equal(rooms.length,1);
   assert.equal(tables.length,2);
   assert.equal(tables[0].body.command,'create-table');
   assert.equal(tables[0].target.room_id,room);
   assert.deepEqual(tables[1],tables[0]);
   assert.equal(r.value.creationFlow,null);
 } finally {r.close();}
});

test('restart after table submission reuses membership and handles a rejected receipt only once',async()=>{
 const storage=store(),requests=[];
 const fetcher=async(_url,options)=>{
   const data=JSON.parse(options.body);
   requests.push(data);
   const {command,command_id}=data.body;
   if(requests.length===2)throw Error('lost response');
   const status=command==='enter-room'?'accepted':'rejected';
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status,
     status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status,detail:'Table unavailable.'}})};
 };
 const connect=()=>{
   const r=runtime(storage,fetcher);
   r.value.root.readGameView=async()=>({status:'empty'});
   r.value.connectRequests(async()=>({}));
   r.value.api.recover(()=>{});
   return r;
 };
 let r=connect();
 const pending=r.value.createGame({room_id:room,name:'Concept',members:['alice']},'Concept',{game_type:'hatterika'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(r.value.creationFlow.entered,true);
 r.close();
 assert.equal(await pending,null);
 r=connect();
 try{
   for(let i=0;i<100&&r.value.creationFlow;i++)await new Promise(resolve=>setTimeout(resolve,5));
   assert.equal(r.value.creationFlow,null);
   assert.deepEqual(requests.map(r=>r.body.command),['enter-room','create-table','create-table']);
   assert.deepEqual(requests[1],requests[2]);
   assert.equal([...r.value.creationFeedback.values()][0].error,'Table unavailable.');
   assert.equal(r.value.root.session.command('ui-table-control').request,null);
 }finally{r.close();}
});

test('locked phone recovery allows notification reads and Hatterika creation after unlock',async()=>{
 const storage=store(),read=storage.read,requests=[];
 let locked=false,checks=0;
 storage.read=key=>{checks++;if(locked)throw Error('Keychain locked');return read(key);};
 const r=runtime(storage,async(url,options)=>{
   const data=JSON.parse(options.body);
   if(url.endsWith('/rooms')){
     requests.push('create-room');
     return {ok:true,json:async()=>({command_id:data.command_id,status:'accepted',room_id:room})};
   }
   const {command_id,command}=data.body;
   requests.push(command);
   const outcome={command_id,status:'accepted'};
   if(command==='create-table')Object.assign(outcome,{match_id:'match',table_id:'table'});
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status:'accepted',
     status_reference:{command_id,lane_id:'lane'},outcome})};
 });
 try{
   r.value.root.readGameView=async()=>({match_id:'match',status:'waiting'});
   r.value.connectRequests(async()=>({}));
   const markRead=()=>r.value.api.request('/notifications/read',account,{ids:['notice']});
   const create=()=>r.value.createGame(null,'Concept',{game_type:'hatterika',notify_room:true});
   locked=true;
   const before=checks;
   r.value.api.recover(()=>{});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(checks,before,'idle recovery must not read protected storage');
   await assert.rejects(markRead(),/temporarily unavailable/);
   await assert.rejects(create(),/temporarily unavailable/);
   assert.deepEqual(requests,[]);
   locked=false;
   await markRead();
   assert.equal((await create()).matchId,'match');
   assert.deepEqual(requests,['read-notifications','create-room','create-table']);
 } finally {r.close();}
});

test('lock during room confirmation resumes the same request and opens one table after unlock',async()=>{
 const storage=store(),read=storage.read,rooms=[],tables=[];
 let locked=false;
 storage.read=key=>{if(locked)throw Error('Keychain locked');return read(key);};
 const r=runtime(storage,async(url,options)=>{
   const data=JSON.parse(options.body);
   if(url.endsWith('/rooms')){
     rooms.push(data);
     if(rooms.length===1)locked=true;
     return {ok:true,json:async()=>({command_id:data.command_id,status:'accepted',room_id:room})};
   }
   tables.push(data);
   const {command_id}=data.body;
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status:'accepted',
     status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status:'accepted',match_id:'match',table_id:'table'}})};
 });
 try{
   r.value.root.readGameView=async()=>({match_id:'match',status:'waiting'});
   r.value.connectRequests(async()=>({}));
   const pending=r.value.createGame(null,'Concept',{game_type:'hatterika'});
   await new Promise(resolve=>setImmediate(resolve));
   assert.ok(locked);
   assert.equal(r.value.roomCommandId,rooms[0].command_id);
   assert.equal(tables.length,0);
   assert.equal(r.value.creationInProgress,true);
   locked=false;
   assert.equal((await pending).matchId,'match');
   assert.equal(rooms.length,2);
   assert.deepEqual(rooms[0],rooms[1]);
   assert.equal(tables.length,1);
   assert.equal(tables[0].target.room_id,room);
   assert.equal(r.value.creationInProgress,false);
 } finally {r.close();}
});

test('creating in an owned room skips redundant membership entry but checks for a previous seat',async()=>{
 const sent=[],reads=[];
 const r=runtime(store(),async(_url,options)=>{
   const request=JSON.parse(options.body);
   sent.push(request);
   const command_id=request.body.command_id;
   return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status:'accepted',
     status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status:'accepted',match_id:'new',table_id:'table'}})};
 });
 try{
   r.value.root.readGameView=async(_,match)=>{
     reads.push(match);
     return match ? {match_id:match,status:'waiting'} : {can_create_new_game:true,table_id:'old',table_revision:8,table:{current_user:{can_leave_seat:true}}};
   };
   r.value.connectRequests(async()=>({}));
   const created=await r.value.createGame({room_id:room,name:'Owned',members:[],creator_id:account.user_id},'Owned',{game_type:'flush'});
   assert.deepEqual(reads,[null,'new']);
   assert.deepEqual(sent.map(r=>r.body.command),['create-table']);
   assert.equal(sent[0].body.payload.replace_table_id,'old');
   assert.equal(sent[0].body.payload.replace_revision,8);
   assert.equal(created.initialView.match_id,'new');
 }finally{r.close();}
});

for(const status of [403,422])for(const stage of ['room','table']){
 test('first '+stage+' refusal '+status+' ends creation and permits another after restart',async()=>{
  const storage=store();let requests=0;
  const connect=()=>{
    const r=runtime(storage,async(_url,options)=>{
      if(++requests===1)return {ok:false,status,json:async()=>({})};
      const {body:{command_id}}=JSON.parse(options.body);
      return {ok:true,json:async()=>({command_id,lane_id:'lane',sequence:1,status:'accepted',
        status_reference:{command_id,lane_id:'lane'},outcome:{command_id,status:'accepted',match_id:'new',table_id:'table'}})};
    });
    r.value.root.readGameView=async()=>({match_id:'new',status:'waiting'});
    r.value.connectRequests(async()=>({}));
    return r;
  };
  const owned={room_id:room,creator_id:'alice',members:['alice'],name:'Owned'};
  let r=connect();
  try{
    await assert.rejects(r.value.createGame(stage==='room'?null:owned,'test',{game_type:'callbreak'}),e=>e.status===status);
    assert.equal(r.value.creationInProgress,false);
    assert.equal(requests,1);
    r.close();r=connect();
    assert.equal((await r.value.createGame(owned,'new',{game_type:'flush'})).matchId,'new');
    assert.equal(requests,2);
  }finally{r.close();}
 });
}
