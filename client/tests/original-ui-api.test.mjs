import {ApiError} from '../src/multiplayer/apiResponse.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DistributedRequestError } from '../src/multiplayer/DistributedHttpTransport.ts';
import { OriginalUiApi } from '../src/multiplayer/OriginalUiApi.ts';
import { DurableCommandClient } from '../src/multiplayer/DurableCommandClient.ts';
import { registerRuntimeRequests, runtimeRequest, sharedPlatformPath } from '../src/multiplayer/RuntimeRequests.ts';
const account={user_id:'user-00000000-0000-0000-0000-000000000001',token:'token'};
const signal=()=>new AbortController().signal;
const view={room_id:'r',table_id:'t',match_id:'m',table_revision:7,durable_game_id:'g',game:{revision:4},status:'waiting',
 game_type:'marriage',table:{phase:'OPEN',current_user:{can_leave_seat:true,can_abandon_match:false,is_in_active_match:false}}};
function receipt(r,status='accepted') {const command_id=r.body.command_id;return {lane_id:'lane',command_id,sequence:1,status,
 status_reference:{lane_id:'lane',command_id},outcome:{command_id,status,...(r.body.command==='create-table'?{table_id:'t',match_id:'m'}:r.body.command==='next-match'?{table_id:'t',match_id:'next'}:{})}};}
function setup(submit,status=async()=>assert.fail()) {
 const sent=[],shared=[],slots=new Map();
 const root={session:{commandSnapshot(slot){return slots.get(slot)??null;},command(slot){if(!slots.has(slot))slots.set(slot,new DurableCommandClient({submit:async r=>{sent.push(r);return submit?submit(r):receipt(r);},status}));return slots.get(slot);},releaseCommand(slot){slots.get(slot)?.close();return slots.delete(slot);}},
 reads:{gameView:async()=>structuredClone(view),lobby:async()=>['lobby'],activity:async k=>[k],preview:async()=>({room_id:'r'}),memberProfiles:async()=>[],ledger:async()=>({})}};
 root.readGameView=(...args)=>root.reads.gameView(...args);
 root.targetForLane=()=>null;
 const api=new OriginalUiApi(root,account,async(...args)=>{shared.push(args);return {user_id:'player',display_name:'Player'};});
 return {api,root,sent,shared};
}
test('authenticated request routing fails closed for unconnected and stale-account calls',async()=>{
 const f=setup();assert.deepEqual(await f.api.request('/rooms',account),['lobby']);
 await f.api.request('/me/profile',account);assert.equal(f.shared.length,1);
 await assert.rejects(f.api.request('/legacy-writer',account,{}),/not connected/);
 await assert.rejects(f.api.request('/rooms',{...account,token:'stale'}),/changed/);
 f.api.close();await assert.rejects(f.api.request('/rooms',account),/changed/);
});
test('original table controls map to table revisions while next deal uses engine revision',async()=>{
 const f=setup();
 f.root.reads.gameView=async(room,match)=>({...view,match_id:match});
 for(const suffix of ['join','table/lock','start','end','table/next-match','next-deal','leave'])await f.api.request('/test-games/r/'+suffix,account,{match_id:'m'});
 assert.deepEqual(f.sent.map(r=>r.body.command),['join-seat','lock','start','end','next-match','NEXT_DEAL','leave-seat']);
 assert.equal(f.sent[0].body.expected_revision,7);assert.equal(f.sent[5].body.expected_revision,4);
 assert.equal(f.sent[5].target.game_id,'g');assert.equal(f.shared.length,0);
});
test('a lost table reply retries the captured revision even if the current match is gone',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}assert.deepEqual(r,first);return receipt(r);});
 await assert.rejects(f.api.request('/test-games/r/start',account,{match_id:'m',play_mode:'manual',rules_revision:undefined}),/lost/);
 f.root.reads.gameView=async(_room,match)=>{if(match!==null)throw new DistributedRequestError(404);return {...view,match_id:'next'};};
 const result=await f.api.request('/test-games/r/start',account,{match_id:'m',play_mode:'manual',rules_revision:undefined});
 assert.equal(result.match_id,'next');assert.equal(f.sent.length,2);assert.equal(first.body.expected_revision,7);
});
test('creation returns the committed match and privacy/invites use room commands',async()=>{
 const f=setup();
 assert.equal((await f.api.request('/test-games/r',account,{name:'Table',player_count:4,game_type:'callbreak'})).match_id,'m');
 assert.deepEqual(f.sent[0].body.payload,{name:'Table',capacity:4,game_type:'callbreak',invitees:[]});
 await f.api.request('/rooms/r',account,{visibility:'private'},undefined,'PATCH');
 await f.api.request('/rooms/r/invitations',account,{invitees:['user-b']});
 assert.deepEqual(f.sent.slice(1).map(r=>[r.target.kind,r.body.command]),[['room','room-visibility'],['room','invite-room']]);
});
test('API registrations cannot cross tokens or survive explicit disposal',()=>{
 const handler=async()=>{};const remove=registerRuntimeRequests(account,handler);
 assert.equal(runtimeRequest(account),handler);
 assert.throws(()=>runtimeRequest({...account,token:'changed'}),/changed/);
 assert.throws(()=>registerRuntimeRequests(account,handler),/already/);
 remove();assert.equal(runtimeRequest(account),null);
 assert.equal(sharedPlatformPath('/friends',{},'DELETE'),false);assert.equal(sharedPlatformPath('/friends'),true);
});

test('accepted table reads retain the selected match',async()=>{
 const f=setup();const matches=[];
 f.root.reads.gameView=async(_room,match)=>{matches.push(match);return structuredClone(view);};
 await f.api.request('/test-games/r/table/lock',account,{match_id:'m'});
 assert.deepEqual(matches,['m','m']);
});
test('completed table replacement retains the original revision on retry',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}assert.deepEqual(r,first);return receipt(r);});
 f.root.reads.gameView=async()=>({...structuredClone(view),can_create_new_game:true});
 const body={name:'Next',player_count:2,game_type:'marriage'};
 await assert.rejects(f.api.request('/test-games/r',account,body),/lost/);
 f.root.reads.gameView=async()=>({...view,table_revision:99});
 await f.api.request('/test-games/r',account,body);
 assert.equal(first.body.payload.replace_table_id,'t');assert.equal(first.body.payload.replace_revision,7);
});
test('failed follow-up read preserves accepted intention without resubmission',async()=>{
 const f=setup();let count=0;
 f.root.reads.gameView=async()=>{if(++count===2)throw Error('read unavailable');return structuredClone(view);};
 await assert.rejects(f.api.request('/test-games/r/table/lock',account,{match_id:'m'}),/read unavailable/);
 await assert.rejects(f.api.request('/test-games/r/start',account,{match_id:'m'}),/previous action/);
 await f.api.request('/test-games/r/table/lock',account,{match_id:'m'});
 assert.equal(f.sent.length,1);
});
test('chat history establishes a baseline before live unread delivery',async()=>{
 const f=setup();let resolveHistory;
 f.root.reads.open=async()=>({lane_id:'chat'});
 f.root.reads.history=()=>new Promise(resolve=>{resolveHistory=resolve;});
 const delivered=[],channel={receive:r=>delivered.push(r)};
 f.api.attachSocial(channel);f.api.selectedRoom='r';
 const history=channel.transport('TABLE_CHAT_HISTORY','m',{},signal());
 while(!resolveHistory)await new Promise(resolve=>setTimeout(resolve,0));
 const old={id:'old',sender_id:'player',sent_at:'2026-01-01T00:00:00Z'};
 await f.api.deliverChat('chat',[old]);assert.equal(delivered.length,0);
 resolveHistory([old]);await history;
 await f.api.deliverChat('chat',[old,{...old,id:'new'}]);
 assert.deepEqual(delivered.map(r=>r.id),['new']);
 f.api.close();assert.equal(channel.transport,undefined);
});

test('restored offscreen intention is reconciled and presented before its slot is retired',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}return receipt(r);});
 await assert.rejects(f.api.request('/test-games/r/table/lock',account,{match_id:'m'}),/lost/);
 f.api.close();
 const restored=new OriginalUiApi(f.root,account,async()=>({}));
 const notices=[];
 restored.recover(message=>notices.push(message));
 for(let i=0;i<100&&!notices.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(notices[0].status,'accepted');assert.equal(notices[0].command,'lock');
 assert.equal(f.sent[1].body.command_id,first.body.command_id);
 assert.equal(f.root.session.command('ui-table-control').request,null);
 await restored.request('/test-games/r/start',account,{match_id:'m'});
 assert.equal(f.sent.at(-1).body.command,'start');
 restored.close();
});

test('own chat messages use the authenticated profile endpoint',async()=>{
 const f=setup();f.root.reads.open=async()=>({lane_id:'chat'});
 f.root.reads.history=async()=>[{id:'own',sender_id:account.user_id,text:'Hello',sent_at:'2026-01-01T00:00:00Z'}];
 const messages=await f.api.messages({kind:'room_chat',room_id:'r'},signal());
 assert.equal(messages[0].sender_name,'Player');assert.equal(f.shared[0][0],'/auth/me');
});

test('UI waits for root receipt recovery instead of racing a second reconciliation',async()=>{
 let finish;
 const f=setup(r=>new Promise(resolve=>{finish=()=>resolve(receipt(r));}));
 const command=f.root.session.command('ui-table-control');
 command.begin({kind:'table',room_id:'r',table_id:'t'}, {command:'lock',match_id:'m',expected_revision:7,payload:{}});
 const background=command.reconcile();await new Promise(resolve=>setTimeout(resolve,0));
 const ui=f.api.request('/test-games/r/table/lock',account,{match_id:'m'});
 finish();await background;await ui;
 assert.equal(f.sent.length,1);
});

test('live game chat uses only cached view and ephemeral endpoint, bounded local history',async()=>{
 const f=setup(),delivered=[],calls=[];
 f.root.ephemeralEnabled=true;f.root.cachedGameView=()=>structuredClone(view);
 f.root.reads.gameView=async()=>assert.fail('unexpected snapshot fetch');
 f.root.reads.ephemeral=async(target,body)=>{
  calls.push([target,body]);return {message:{type:'TABLE_CHAT_MESSAGE',id:body.command_id,
   room_id:'r',match_id:'m',sender_id:account.user_id,text:body.payload.text,ephemeral:true,sent_at:Date.now(),expires_at:Date.now()+30000}};
 };
 const channel={receive:row=>delivered.push(row)};f.api.attachSocial(channel);f.api.selectedRoom='r';
 assert.deepEqual((await channel.transport('TABLE_CHAT_HISTORY','m',{},signal())).messages,[]);
 const ack=await channel.transport('TABLE_CHAT_SEND','m',{text:'Hi'},signal());
 assert.equal(calls[0][0].kind,'table');assert.equal(calls[0][1].expected_revision,7);
 assert.equal(f.sent.length,0);assert.equal(delivered.length,1);
 f.api.deliverEphemeral(ack.message);assert.equal(delivered.length,1);
 f.api.deliverEphemeral({...ack.message,id:'wrong-room',room_id:'other'});assert.equal(delivered.length,1);
 f.api.deliverEphemeral({...ack.message,id:'expired',expires_at:0});assert.equal(delivered.length,1);
 for(let n=0;n<110;n++)f.api.deliverEphemeral({...ack.message,id:'live-'+n});
 assert.equal((await channel.transport('TABLE_CHAT_HISTORY','m',{},signal())).messages.length,100);
 f.api.close();assert.equal(channel.transport,undefined);
});

test('room chat push uses committed names without profile or history fetch',async()=>{
 const f=setup(),received=[];
 f.root.targetForLane=()=>({kind:'room_chat',room_id:'r'});
 const stop=f.api.observeChat('/rooms/r/chat',rows=>received.push(rows));
 const row={id:'message',sender_id:account.user_id,sender_name:'Alice',text:'Hi',sent_at:'2026-01-01T00:00:00Z'};
 await f.api.deliverChat('room-chat',[row]);
 assert.equal(received[0][0].sender_name,'Alice');assert.equal(typeof received[0][0].sent_at,'number');
 assert.equal(f.shared.length,0);assert.equal(f.sent.length,0);
 stop();await f.api.deliverChat('room-chat',[row]);assert.equal(received.length,1);f.api.close();
});

test('native fallback IDs satisfy the server contract for table chat and every poke route',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
 Object.defineProperty(globalThis,'crypto',{value:undefined,configurable:true});
 try{
  const f=setup(),bodies=[];f.root.ephemeralEnabled=true;f.root.cachedGameView=()=>structuredClone(view);
  f.root.reads.ephemeral=async(_target,body)=>{bodies.push(body);return {message:null};};
  const channel={};f.api.attachSocial(channel);f.api.selectedRoom='r';
  await channel.transport('TABLE_CHAT_SEND','m',{text:'hello'},signal());
  await channel.transport('TABLE_POKE_SEND','m',{recipient_player_id:2,reaction:'love'},signal());
  await f.api.request('/test-games/r/poke',account,{match_id:'m',text:'hello',recipient_player_id:2});
  assert.equal(bodies.length,3);
  assert.equal(new Set(bodies.map(b=>b.command_id)).size,3);
  for(const body of bodies){assert.match(body.command_id,/^[A-Za-z0-9_-]{1,128}$/);assert.equal(body.expected_revision,7);}
  f.api.close();
 }finally{if(descriptor)Object.defineProperty(globalThis,'crypto',descriptor);else delete globalThis.crypto;}
});
const endedView=()=>({...structuredClone(view),status:'ended',table:{phase:'ENDED',current_user:{can_leave_seat:false,can_abandon_match:false,is_in_active_match:false}}});
test('leaving an already closed table succeeds without another mutation',async()=>{
 for(const suffix of ['leave','table/leave-seat','table/abandon']){
  const f=setup();f.root.reads.gameView=async()=>endedView();
  const result=await f.api.request('/test-games/r/'+suffix,account,{match_id:'m'});
  assert.equal(result.status,'ended');assert.equal(f.sent.length,0);f.api.close();
 }
});
test('a definitive leave rejection racing closure reconciles to the ended table',async()=>{
 const f=setup(r=>receipt(r,'rejected'));let reads=0;
 f.root.reads.gameView=async()=>++reads===1?structuredClone(view):endedView();
 const result=await f.api.request('/test-games/r/leave',account,{match_id:'m'});
 assert.equal(result.status,'ended');assert.equal(f.sent.length,1);f.api.close();
});
test('a leave rejection while the table is still active remains an error',async()=>{
 const f=setup(r=>receipt(r,'rejected'));
 await assert.rejects(f.api.request('/test-games/r/leave',account,{match_id:'m'}),{status:409});f.api.close();
});
test('closure does not discard or resubmit an unresolved leave intention',async()=>{
 const f=setup(()=>{throw Error('lost reply');});
 await assert.rejects(f.api.request('/test-games/r/leave',account,{match_id:'m'}),/lost reply/);
 const original=f.root.session.command('ui-table-control').request;
 f.root.reads.gameView=async()=>endedView();
 await assert.rejects(f.api.request('/test-games/r/leave',account,{match_id:'m'}),/lost reply/);
 assert.deepEqual(f.sent[1],original);assert.equal(f.root.session.command('ui-table-control').pending,true);f.api.close();
});

test('a recovered leave rejection after a lost reply recognizes closure without a new ID',async()=>{
 let attempts=0;const f=setup(r=>{if(++attempts===1)throw Error('lost reply');return receipt(r,'rejected');});
 await assert.rejects(f.api.request('/test-games/r/leave',account,{match_id:'m'}),/lost reply/);
 const original=f.sent[0];f.root.reads.gameView=async()=>endedView();
 const result=await f.api.request('/test-games/r/leave',account,{match_id:'m'});
 assert.equal(result.status,'ended');assert.deepEqual(f.sent[1],original);f.api.close();
});

test('Play creation sends room notification intent with selected invitations',async()=>{
 const f=setup();
 await f.api.request('/test-games/r',account,{name:'Friday',player_count:10,game_type:'flush',invitees:['user-b'],notify_room:true});
 assert.deepEqual(f.sent[0].body.payload,{name:'Friday',capacity:10,game_type:'flush',invitees:['user-b'],notify_room:true});
});

test('automatic Marriage capacity is left to the server and Call Break preserves five-player choice',async()=>{
 const f=setup();
 await f.api.request('/test-games/r',account,{name:'Marriage',game_type:'marriage',notify_room:true});
 assert.deepEqual(f.sent[0].body.payload,{name:'Marriage',game_type:'marriage',invitees:[],notify_room:true});
 await f.api.request('/test-games/r',account,{name:'Call Break',game_type:'callbreak',player_count:5,notify_room:true});
 assert.equal(f.sent[1].body.payload.capacity,5);
});

test('ordinary table discard uses a durable personal command without seat departure',async()=>{
 const f=setup();
 await f.api.request('/active-tables/discard',account,{room_id:'r',table_id:'t',match_id:'m'});
 assert.equal(f.sent.length,1);
 assert.deepEqual(f.sent[0].target,{kind:'recipient',recipient_id:account.user_id.slice(5)});
 assert.equal(f.sent[0].body.command,'discard-table');
 assert.deepEqual(f.sent[0].body.payload,{table_id:'t',match_id:'m'});
});
test('chat, poke and settlement notices reach the original bell and its mark-read command',async()=>{
 const f=setup();
 f.root.reads.recipient=async()=>({lane_id:'recipient'});
 f.root.reads.history=async()=>['chat','poke','settlement_requested','settlement_accepted'].map((kind,index)=>({id:String(index),kind,actor_id:account.user_id,created_at:'2026-10-07T11:00:00Z',read:false,payload:{room_id:'r'}}));
 f.root.reads.legacy=async()=>({items:[]});
 const notifications=await f.api.request('/notifications',account);
 assert.deepEqual(notifications.map(row=>row.kind),['chat','poke','settlement_requested','settlement_accepted']);
 await f.api.request('/notifications/read',account,{});
 assert.equal(f.sent[0].body.command,'read-notifications');
 assert.deepEqual(f.sent[0].body.payload.ids,['0','1','2','3']);
});

test('card theme creation and updates use durable room/table commands',async()=>{
 const f=setup();
 await f.api.request('/test-games/r',account,{game_type:'flush',name:'Cards',card_theme:'annapurna'});
 assert.equal(f.sent[0].body.command,'create-table');assert.equal(f.sent[0].body.payload.card_theme,'annapurna');
 await f.api.request('/test-games/r/card-theme',account,{match_id:'m',card_theme:'lumbini'});
 assert.equal(f.sent[1].body.command,'card-theme');assert.equal(f.sent[1].body.expected_revision,7);
 assert.equal(f.sent[1].target.kind,'table');assert.deepEqual(f.sent[1].body.payload,{card_theme:'lumbini'});
 assert.equal(f.shared.length,0);
});

test('accepted end closes the UI even when the released table projection disappears',async()=>{
 const f=setup();let reads=0;
 f.root.reads.gameView=async()=>{reads++;if(reads>1)throw new DistributedRequestError(404);return structuredClone(view);};
 const result=await f.api.request('/test-games/r/end',account,{match_id:'m'});
 assert.equal(result.status,'ended');assert.equal(result.match_id,'m');assert.equal(result.table.phase,'ENDED');
 assert.equal(reads,1);assert.equal(f.sent.length,1);
 assert.equal(f.root.session.command('ui-table-control').request,null);
 f.api.close();
});

test('a rejected end retains error feedback and never reports successful closure',async()=>{
 const f=setup(r=>receipt(r,'rejected'));
 await assert.rejects(f.api.request('/test-games/r/end',account,{match_id:'m'}),/rejected/);
 assert.equal(f.sent.length,1);f.api.close();
});

test('a definitive end rejection racing an already-closed table returns closure without another command',async()=>{
 const f=setup(r=>receipt(r,'rejected'));let reads=0;
 f.root.reads.gameView=async()=>++reads===1?structuredClone(view):endedView();
 const result=await f.api.request('/test-games/r/end',account,{match_id:'m'});
 assert.equal(result.status,'ended');assert.equal(f.sent.length,1);f.api.close();
});

test('restored successful creation refreshes its projection before reporting success without duplication',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}return receipt(r);});
 await assert.rejects(f.api.request('/test-games/r',account,{game_type:'flush',name:'Table'}),/lost/);
 f.api.close();
 let refreshed=false;
 f.root.reads.gameView=async()=>{refreshed=true;return structuredClone(view);};
 const restored=new OriginalUiApi(f.root,account,async()=>({}));
 const notices=[];
 restored.recover(notice=>{assert.equal(refreshed,true);assert.equal(f.root.session.command('ui-table-control').request,null);notices.push(notice);});
 for(let i=0;i<100&&!notices.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(notices[0].status,'accepted');assert.equal(notices[0].command,'create-table');assert.equal(notices[0].commandId,first.body.command_id);
 assert.equal(f.sent.length,2);
 assert.equal(f.sent[1].body.command_id,first.body.command_id);
 restored.close();
});

test('restored creation rejection stays distinct from successful recovery',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}return {...receipt(r,'rejected'),outcome:{command_id:r.body.command_id,status:'rejected',detail:'This room has reached its open-table limit.'}};});
 await assert.rejects(f.api.request('/test-games/r',account,{game_type:'flush',name:'Table'}),/lost/);
 f.api.close();
 const restored=new OriginalUiApi(f.root,account,async()=>({})),notices=[];
 restored.recover(notice=>notices.push(notice));
 for(let i=0;i<100&&!notices.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(notices[0].status,'rejected');assert.equal(notices[0].message,'This room has reached its open-table limit.');
 assert.equal(f.sent[1].body.command_id,first.body.command_id);
 restored.close();
});

test('a newly pending creation recovers offscreen without remount or a new command identity',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost response');}return receipt(r);});
 const notices=[];f.api.recover(notice=>notices.push(notice));
 try {
   await assert.rejects(f.api.request('/test-games/r',account,{game_type:'flush',name:'Table'}),/lost/);
   for(let i=0;i<400&&!notices.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
   assert.equal(notices.length,1);assert.equal(notices[0].status,'accepted');
   assert.equal(notices[0].commandId,first.body.command_id);
   assert.equal(f.sent.length,2);assert.equal(f.sent[1].body.command_id,first.body.command_id);
   assert.equal(f.root.session.command('ui-table-control').request,null);
 } finally {f.api.close();}
});

test('in-game invites use the current table identity and revision with durable same-ID retry',async()=>{
 let first;
 const f=setup(r=>{if(!first){first=r;throw Error('lost invitation response');}assert.deepEqual(r,first);return receipt(r);});
 const payload={match_id:'m',recipients:['user-b','user-c']};
 await assert.rejects(f.api.request('/test-games/r/table/invite-table',account,payload),/lost invitation/);
 await f.api.request('/test-games/r/table/invite-table',account,payload);
 assert.equal(f.sent.length,2);
 assert.equal(f.sent[0].target.kind,'table');assert.equal(f.sent[0].target.table_id,'t');
 assert.equal(f.sent[0].body.command,'invite-table');assert.equal(f.sent[0].body.match_id,'m');
 assert.equal(f.sent[0].body.expected_revision,7);assert.deepEqual(f.sent[0].body.payload,{recipients:['user-b','user-c']});
 assert.equal(f.shared.length,0);
 f.api.close();
});

test('creation rejection retains the occupied table context for Return and Leave recovery',async()=>{
 const context={code:'PLAYER_ALREADY_AT_TABLE',room_id:'previous-room',match_id:'previous-match',requires_leave_game:true,departure_command:'leave'};
 const f=setup(r=>({...receipt(r,'rejected'),outcome:{command_id:r.body.command_id,status:'rejected',detail:'Leave your existing seat before creating another table.',context}}));
 const notices=[];f.api.recover(notice=>notices.push(notice));
 try{
  await assert.rejects(f.api.request('/test-games/r',account,{game_type:'marriage',name:'Table'}),error=>error.detail?.match_id==='previous-match');
  assert.equal(notices.length,1);
  assert.deepEqual(notices[0].context,context);
  assert.equal(notices[0].status,'rejected');
 }finally{f.api.close();}
});

test('pending ledger discovery uses distributed reads and preserves its pagination cursor', async()=>{
 const f=setup(), calls=[];
 f.root.reads.pendingLedgerRooms=async(cursor,abortSignal)=>{calls.push({cursor,abortSignal});return {items:[{room_id:'member-room',name:'Friday cards'}],next_room_id:null};};
 const response=await f.api.request('/ledger/rooms?after_room_id=Friday%20%26%20cards',account);
 assert.equal(response.items[0].room_id,'member-room');
 assert.equal(calls[0].cursor,'Friday & cards');
 assert.ok(calls[0].abortSignal instanceof AbortSignal);
 assert.equal(f.shared.length,0);assert.equal(f.sent.length,0);
 f.api.close();
});

test('targeted notification reads use only supplied IDs without fetching all unread notices',async()=>{
 const f=setup();
 f.root.reads.recipient=async()=>{throw new Error('must not fetch notifications');};
 await f.api.request('/notifications/read',account,{ids:['selected','selected']});
 assert.equal(f.sent.length,1);
 assert.deepEqual(f.sent[0].body.payload.ids,['selected']);
 await f.api.request('/notifications/read',account,{ids:[]});
 assert.equal(f.sent.length,1);
});

test('optimistic room/direct chat retries retain the captured command ID after a lost response',async()=>{
 for(const path of ['/rooms/r/chat','/friends/user-00000000-0000-0000-0000-000000000002/messages']){
  let attempts=0;
  const f=setup(r=>{if(attempts++===0)throw Error('lost response');return receipt(r);});
  f.api.messages=async()=>[{id:'saved',command_id:'captured-chat',sender_id:account.user_id,text:'Hello',sent_at:Date.now()}];
  const body={text:'Hello',client_message_id:'captured-chat'};
  await assert.rejects(f.api.request(path,account,body),/lost response/);
  await assert.rejects(f.api.request(path,account,{...body,client_message_id:'different-chat'}),/previous action/);
  const saved=await f.api.request(path,account,body);
  assert.equal(saved.id,'saved');assert.equal(f.sent.length,2);
  assert.deepEqual(f.sent[0],f.sent[1]);assert.equal(f.sent[0].body.command_id,'captured-chat');
  assert.deepEqual(f.sent[0].body.payload,{text:'Hello'});f.api.close();
 }
});

test('chat ingress errors retain the command while accepted-history read failures never create a second send',async()=>{
 let attempts=0,reads=0;
 const f=setup(r=>{if(attempts++===0)throw new DistributedRequestError(429,'Try later');return receipt(r);});
 f.api.messages=async()=>{if(reads++===0)throw new ApiError(404,'Profile unavailable');return [{id:'saved',command_id:'original',sender_id:account.user_id,text:'Hello',sent_at:Date.now()}];};
 const path='/rooms/r/chat',body={text:'Hello',client_message_id:'original'};
 await assert.rejects(f.api.request(path,account,body),error=>error.preserveChatId===true&&error.status===429);
 await assert.rejects(f.api.request(path,account,body),error=>error.preserveChatId===true&&error.status===404);
 assert.equal((await f.api.request(path,account,body)).id,'saved');
 assert.equal(f.sent.length,2);assert.deepEqual(f.sent[0],f.sent[1]);f.api.close();
});

test('pending button requests retain diagnostics but present a line during automatic recovery',async()=>{
 const {playerError}=await import('../src/multiplayer/playerError.ts');
 const {isActivityCopy}=await import('../src/multiplayer/activityCopy.ts');
 for(const original of [Error('lost response'),new DistributedRequestError(503,'gateway temporarily unavailable')]){
  let first;
  const f=setup(request=>{if(!first){first=request;throw original;}assert.deepEqual(request,first);return receipt(request);});
  await assert.rejects(f.api.request('/test-games/r/table/lock',account,{match_id:'m'}),error=>{
   assert.equal(error.message,original.message);
   assert.equal(isActivityCopy(playerError(error)),true);return true;
  });
  const restored=new OriginalUiApi(f.root,account,async()=>({}));const notices=[];
  restored.recover(notice=>notices.push(notice));
  for(let i=0;i<100&&!notices.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(notices[0].status,'accepted');restored.close();f.api.close();
 }
});

test('private Hatterika table and social requests use the shared authenticated API', () => {
  assert.equal(sharedPlatformPath('/hatterika'), true);
  assert.equal(sharedPlatformPath('/hatterika', {}), false);
  assert.equal(sharedPlatformPath('/hatterika/room-1?social_tag=abc'), true);
  assert.equal(sharedPlatformPath('/hatterika/room-1/social', { event: { kind: 'chat' } }), true);
  assert.equal(sharedPlatformPath('/hatterika/room-1/social/other'), false);
});

test('overlapping notification acknowledgements wait for the shared slot and skip cancelled polls',async()=>{
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const f=setup(async r=>{await gate;return receipt(r);});
 const read=(id,signal)=>f.api.request('/notifications/read',account,{ids:[id]},signal);
 const controller=new AbortController();
 const first=read('a'), cancelled=read('b',controller.signal), last=read('c');
 const done=Promise.all([first,assert.rejects(cancelled,/cancelled/),last]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.sent.length,1);
 controller.abort();release();await done;
 assert.deepEqual(f.sent.map(r=>r.body.payload.ids),[['a'],['c']]);
});
test('an ambiguous notification reply reuses its command and only submits additional IDs afterwards',async()=>{
 let lost=true;
 const f=setup(r=>{if(lost){lost=false;throw Error('offline');}return receipt(r);});
 await assert.rejects(f.api.request('/notifications/read',account,{ids:['a']}));
 await f.api.request('/notifications/read',account,{ids:['a','b']});
 assert.deepEqual(f.sent.map(r=>r.body.payload.ids),[['a'],['a'],['b']]);
 assert.equal(f.sent[0].body.command_id,f.sent[1].body.command_id);
});
test('a new bell action waits for notification recovery after restart',async()=>{
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const f=setup(async r=>{await gate;return receipt(r);});
 f.root.session.command('ui-notifications').begin({kind:'recipient',recipient_id:account.user_id.slice(5)},
   {command:'read-notifications',payload:{ids:['old']}});
 const restored=new OriginalUiApi(f.root,account,async()=>({}));
 try{
   restored.recover(()=>{});
   const next=restored.request('/notifications/read',account,{ids:['new']});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(f.sent.length,1);
   release();await next;
   assert.deepEqual(f.sent.map(r=>r.body.payload.ids),[['old'],['new']]);
 }finally{restored.close();f.api.close();}
});

test('a matching join view skips only the pre-seat read and never enters the payload',async()=>{
 for(const game_type of ['flush','marriage','callbreak','hatterika']){
   const f=setup();
   let reads=0;
   f.root.readGameView=async()=>{
     assert.equal(f.sent.length,1);
     reads++;
     return {...view,game_type,table_revision:8};
   };
   const result=await f.api.request('/test-games/r/join',account,{match_id:'m',joinView:{
     room_id:'r',table_id:'t',match_id:'m',table_revision:7,
   }});
   assert.equal(result.table_revision,8);
   assert.equal(reads,1);
   assert.equal(f.sent[0].body.expected_revision,7);
   assert.deepEqual(f.sent[0].body.payload,{});
   assert.equal(f.sent[0].body.command,'join-seat');
 }
});
test('a different match cannot redirect a seat request and a lost reply preserves the captured target',async()=>{
 let lost=true;
 const f=setup(r=>{if(lost){lost=false;throw Error('offline');}return receipt(r);});
 const join=match_id=>f.api.request('/test-games/r/join',account,{match_id:'m',joinView:{
   room_id:'r',table_id:'other',match_id,table_revision:15,
 }});
 await join('different');
 assert.equal(f.sent[0].target.table_id,'t');
 assert.equal(f.sent.length,2);
 assert.deepEqual(f.sent[1],f.sent[0]);
});

test('a lobby invitation uses its own table and a mismatched hint must recheck the list',async()=>{
 const f=setup();
 const joinView={room_id:'r',table_id:'t',match_id:'m',table_revision:4,invitation_id:'i'};
 await f.api.request('/test-games/invitations/i/accept',account,{joinView});
 assert.deepEqual(f.sent[0].target,{kind:'table',room_id:'r',table_id:'t'});
 assert.deepEqual(f.sent[0].body.payload,{invitation_id:'i',accept:true});
 assert.equal(f.sent[0].body.expected_revision,4);
 f.root.reads.tableInvitations=async()=>({items:[]});
 await assert.rejects(f.api.request('/test-games/invitations/expired/accept',account,{joinView}),/no longer available/);
 assert.equal(f.sent.length,1);
});

test('one invitation tap survives a lost acceptance reply without reloading the invitation list',async()=>{
 let lost=true;
 const f=setup(r=>{if(lost){lost=false;throw TypeError('fetch failed');}return receipt(r);});
 const joinView={room_id:'r',table_id:'t',match_id:'m',table_revision:4,invitation_id:'i'};
 await f.api.request('/test-games/invitations/i/accept',account,{joinView});
 assert.equal(f.sent.length,2);
 assert.deepEqual(f.sent[0],f.sent[1]);
 assert.equal(f.root.session.commandSnapshot('ui-invitations'),null);
});

test('a transient board read failure after seat acceptance only repeats the read',async()=>{
 const f=setup();
 let reads=0;
 f.root.readGameView=async()=>{if(++reads===1)throw new DistributedRequestError(503);return view;};
 const result=await f.api.request('/test-games/r/join',account,{match_id:'m',joinView:view});
 assert.equal(result.match_id,'m');
 assert.equal(reads,2);
 assert.equal(f.sent.length,1);
 assert.equal(f.root.session.commandSnapshot('ui-table-control'),null);
});

test('an explicit refusal or cancellation stops join recovery',async()=>{
 const refused=setup(()=>{throw new DistributedRequestError(403);});
 await assert.rejects(refused.api.request('/test-games/r/join',account,{match_id:'m'}),e=>e.status===403);
 assert.equal(refused.sent.length,1);
 const controller=new AbortController();
 const f=setup(()=>{throw TypeError('fetch failed');});
 const joining=f.api.request('/test-games/r/join',account,{match_id:'m'},controller.signal);
 await new Promise(resolve=>setImmediate(resolve));
 controller.abort();
 await assert.rejects(joining,/cancelled/);
 assert.equal(f.sent.length,1);
 assert.deepEqual(f.root.session.commandSnapshot('ui-table-control').request,f.sent[0]);
});

test('a lost status response retries the known receipt without submitting another seat command',async()=>{
 const references=[];
 const f=setup(r=>({...receipt(r,'pending'),outcome:null}),async reference=>{
   references.push(reference);
   if(references.length===1)throw new DistributedRequestError(503);
   return receipt(f.sent[0]);
 });
 const result=await f.api.request('/test-games/r/join',account,{match_id:'m',joinView:view});
 assert.equal(result.match_id,'m');
 assert.equal(f.sent.length,1);
 assert.equal(references.length,2);
 assert.deepEqual(references[0],references[1]);
});

test('ledger retires a background-confirmed batch before marking the requested transfer',async()=>{
 const f=setup(), slot=f.root.session.command('ui-ledger');
 slot.begin({kind:'room',room_id:'r'},{command:'create-settlement',payload:{scope:'table',table_id:'t'}});
 await slot.reconcile(signal());
 await f.api.request('/rooms/r/ledger/settlements/b/transfers/p/mark-paid',account,{});
 assert.deepEqual(f.sent.map(r=>r.body.command),['create-settlement','settlement-action']);
 assert.deepEqual(f.sent[1].body.payload,{batch_id:'b',transfer_id:'p',action:'mark-paid'});
 assert.equal(f.root.session.commandSnapshot('ui-ledger'),null);
});
test('lost ledger replies reuse one command ID and rejection prevents a follow-up write',async()=>{
 let lost=true;
 const f=setup(r=>{if(lost){lost=false;throw TypeError('lost');}return receipt(r);});
 await f.api.request('/rooms/r/ledger/settlements',account,{table_id:'t',scope:'table'});
 assert.equal(f.sent.length,2);
 assert.deepEqual(f.sent[0],f.sent[1]);
 const g=setup(r=>receipt(r,'rejected'));
 g.root.session.command('ui-ledger').begin({kind:'room',room_id:'r'},{command:'create-settlement',payload:{scope:'table',table_id:'t'}});
 await assert.rejects(g.api.request('/rooms/r/ledger/settlements/b/transfers/p/confirm',account,{}));
 assert.equal(g.sent.length,1);
});
test('unconfirmed chats stay pinned to the recipient while other conversations send',async()=>{
 for(const prefix of ['direct','room']){
  const path=id=>prefix==='direct'?'/friends/user-'+id+'/messages':'/rooms/'+id+'/chat';
  const f=setup(r=>{if(r.body.command_id==='a')throw TypeError('lost');return receipt(r);});
  f.api.messages=async()=>[{id:'ok',command_id:'b',text:'B'}];
  await assert.rejects(f.api.request(path('alice'),account,{text:'A',client_message_id:'a'}));
  assert.equal((await f.api.request(path('bob'),account,{text:'B',client_message_id:'b'})).id,'ok');
  await assert.rejects(f.api.request(path('alice'),account,{text:'A',client_message_id:'a'}));
  assert.deepEqual(f.sent[0],f.sent[2]);
  assert.notDeepEqual(f.sent[0].target,f.sent[1].target);
 }
});

test('accepted seat and queue joins never fall back to another match after closure',async()=>{
 for(const action of ['join','table/join-queue']){
  const f=setup();
  f.root.readGameView=async(_,match)=>{
   assert.equal(match,'m');
   if(f.sent.length)throw new DistributedRequestError(404);
   return view;
  };
  await assert.rejects(f.api.request('/test-games/r/'+action,account,{match_id:'m'}),e=>e.status===410);
  assert.equal(f.sent.length,1);
  assert.equal(f.root.session.command('ui-table-control').request,null);
 }
});

test('retry of accepted Call Break pause survives completion without leaving twice',async()=>{
 const f=setup();let finished=false;
 f.root.readGameView=async()=>{
  if(!finished && f.sent.length){finished=true;throw new DistributedRequestError(503);}
  return {...view,game_type:'callbreak',table:{phase:finished?'COMPLETED':'STARTED',
   current_user:{can_pause_match:!finished,can_leave_seat:finished}}};
 };
 const leave=()=>f.api.request('/test-games/r/leave',account,{match_id:'m'});
 await assert.rejects(leave(),e=>e.status===503);
 assert.equal((await leave()).table.phase,'COMPLETED');
 assert.deepEqual(f.sent.map(r=>r.body.command),['pause-seat']);
 assert.equal(f.root.session.command('ui-table-control').request,null);
});

test('inbox isolates missing profiles and shares one lookup per actor per refresh',async()=>{
 const f=setup(),calls=[];
 f.root.reads.recipient=async()=>({lane_id:'inbox'});
 f.root.reads.legacy=async()=>({items:[]});
 f.root.reads.history=async()=>Array.from({length:102},(_,i)=>({id:String(i),kind:'chat',
   actor_id:i<100?'user-2':i===100?'user-3':null,created_at:'2026-10-07T11:00:00Z'}));
 const api=new OriginalUiApi(f.root,account,async path=>{
   calls.push(path);
   if(path.endsWith('user-2'))throw new ApiError(404,'Missing');
   return {user_id:'user-3',display_name:'Sam'};
 });
 const items=await api.request('/notifications',account);
 assert.deepEqual(calls,['/players/user-2','/players/user-3']);
 assert.equal(items.length,102);
 assert.deepEqual(items[0].actor,{user_id:'user-2',display_name:''});
 assert.equal(items[100].actor.display_name,'Sam');
 assert.equal(items[101].actor.user_id,'');
 const expired=new OriginalUiApi(f.root,account,async()=>{throw new ApiError(401,'Expired');});
 await assert.rejects(expired.request('/notifications',account),e=>e.status===401);
});

test('invitations, chat history and live chat tolerate missing profiles and deduplicate lookups',async()=>{
 const {root}=setup(),calls=[],api=new OriginalUiApi(root,account,async path=>{
   calls.push(path);if(path.endsWith('/missing'))throw new ApiError(404,'Missing');
   return {user_id:'present',display_name:'Sam'};
 });
 const rows=Array.from({length:101},(_,i)=>({id:String(i),sender_id:i?'missing':'present',
   inviter_id:i?'missing':'present',text:'hi',sent_at:'2026-01-01T00:00:00Z'}));
 root.reads.roomInvitations=root.reads.tableInvitations=async()=>({items:rows});
 root.reads.open=async()=>({lane_id:'lane'});
 root.reads.history=async()=>rows;
 root.reads.legacy=async()=>({items:[]});
 for(const path of ['/room-invitations','/test-games/invitations','/rooms/r/chat','/friends/missing/messages']){
   calls.length=0;
   const items=await api.request(path,account);
   assert.equal(items.length,101);
   assert.equal(items[0].inviter?.display_name??items[0].sender_name,'Sam');
   assert.equal(items[1].inviter?.display_name??items[1].sender_name,'');
   assert.equal(calls.filter(p=>p.endsWith('/missing')).length,1);
 }
 calls.length=0;
 root.targetForLane=()=>({kind:'room_chat',room_id:'r'});
 let live;api.observeChat('/rooms/r/chat',items=>live=items);
 await api.deliverChat('lane',rows);
 assert.equal(live.length,101);assert.deepEqual(calls,['/players/missing']);
 api.close();
});

test('lost table chat reply does not block another table in the same room',async()=>{
 const f=setup();
 f.api.messages=async target=>{
   if(target.table_id==='t1')throw Error('history unavailable');
   return [{command_id:'second',text:'hi'}];
 };
 const send=(table_id,id)=>f.api.sendMessage({kind:'table_chat',room_id:'r',table_id},'hi',signal(),id);
 await assert.rejects(send('t1','first'),/history unavailable/);
 assert.equal((await send('t2','second')).text,'hi');
 await assert.rejects(send('t1','first'),/history unavailable/);
 assert.deepEqual(f.sent.map(r=>r.body.command_id),['first','second']);
});

test('a rematch on the same chat lane delivers new messages to the current match once',async()=>{
 const f=setup(),events=[],channel={receive:event=>events.push(event)};
 f.api.attachSocial(channel);f.api.selectedRoom='r';
 f.root.readGameView=async(_,match)=>({...view,match_id:match});
 f.root.reads.open=async()=>({lane_id:'lane'});
 const old={id:'old',sender_id:'user-b',sent_at:'2026-01-01T00:00:00Z'};
 f.root.reads.history=async()=>[old];
 for(const match of ['original','rematch'])await channel.transport('TABLE_CHAT_HISTORY',match,{},signal());
 for(let i=0;i<2;i++)await f.api.deliverChat('lane',[old,{...old,id:'new'}]);
 assert.deepEqual(events.map(e=>[e.id,e.match_id]),[['new','rematch']]);
 f.api.close();
});

test('inbox bulk selection continues below displayed rows without loading profiles or including new arrivals',async()=>{
 const f=setup();
 const row=id=>({id,actor_id:'a',kind:'friend_accepted',created_at:'2026-01-01T00:00:00Z'});
 const rows=['b','c','d'].map(row);
 f.root.reads.inbox=async before=>{
   const i=before?rows.findIndex(r=>r.id===before.id)+1:0;
   return {items:[rows[i]],next_before:i+1<rows.length?{at:rows[i].created_at,id:rows[i].id}:null};
 };
 const first=await f.api.request('/notifications?pages=1',account);
 assert.deepEqual(first.items.map(r=>r.id),['b']);
 const calls=f.shared.length;
 rows.unshift(row('a'));
 assert.deepEqual(await f.api.request('/notifications/older?'+new URLSearchParams(first.before),account),['c','d']);
 assert.equal(f.shared.length,calls);
 assert.deepEqual((await f.api.request('/notifications?pages=2',account)).items.map(r=>r.id),['a','b']);
});

test('a lost rematch reply recovers the exact replacement even with multiple tables',async()=>{
 let first;
 const f=setup(r=>{
   if(!first){first=r;throw Error('lost reply');}
   assert.deepEqual(r,first);return receipt(r);
 });
 const reads=[];
 f.root.reads.gameView=async(room,match)=>{
   reads.push(match);
   return match?{...view,match_id:match}:{...view,table_id:'another',match_id:'unrelated'};
 };
 const play=()=>f.api.request('/test-games/r/table/next-match',account,{match_id:'m'});
 await assert.rejects(play(),/lost reply/);
 assert.equal((await play()).match_id,'next');
 assert.deepEqual(reads,['m','next']);
});
test('a vanished replacement never redirects a rematch to the default table',async()=>{
 const f=setup();
 f.root.reads.gameView=async(room,match)=>{
   assert.ok(match);
   if(match==='next')throw new DistributedRequestError(404);
   return view;
 };
 await assert.rejects(f.api.request('/test-games/r/table/next-match',account,{match_id:'m'}),e=>e.status===410);
 assert.equal(f.root.session.commandSnapshot('ui-table-control'),null);
});
