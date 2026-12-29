import {actionIds, type NotificationAction} from './notificationActions.ts';
import {isRetryingRequest, markRetryingRequest} from './retryingRequest.ts';
import { ApiError } from './apiResponse.ts';
import { DistributedRequestError } from './DistributedHttpTransport.ts';
import type { TableSocialChannel, TableMessage, SocialAck } from './TableSocialChannel';
import type { LegacyCursor } from './DistributedReadClient.ts';
import type { Session } from './session';
import type { UiRequest } from './RuntimeRequests.ts';
import { sharedPlatformPath } from './RuntimeRequests.ts';
import type { DistributedRootRuntime } from './DistributedRoot.ts';
import { DistributedUiIntent, sameIntent } from './DistributedUiIntent.ts';
import type { CommandTarget, Json, DurableReceipt } from './DurableCommandClient.ts';
import { JournalReadUnavailable, newCommandId } from './DurableCommandClient.ts';
import { gameTarget, tableTarget } from './DistributedControls.ts';
import type { LeaveView } from './DistributedScreenController.ts';
import { GameRequestError } from './PendingGameAction.ts';

type Payload = {[key:string]:Json};
export type UiRecoveryNotice = {status:'accepted';command:string;commandId?:string;roomId?:string;skipped?:string[]} | {status:'rejected';message:string;command?:string;commandId?:string;roomId?:string;context?: import('./PendingGameAction').GameRequestDetail};
// Retain the existing primary slots for recovery across upgrades. A bounded
// overflow pool keeps one offline conversation from locking every other chat.
const extraChatSlots=Array.from({length:8},(_,i)=>'ui-chat-'+i);
const uiSlots=['ui-table-control','ui-room-settings','ui-ledger','ui-invitations','ui-friendship','ui-notifications','ui-direct-chat','ui-room-chat','ui-table-chat',...extraChatSlots];
export class OriginalUiApi {
  readonly request:UiRequest;
  // A room-and-table workflow owns its own retries, including after a restart.
  tableCreationId?: (roomId:string) => string|undefined;
  private root:DistributedRootRuntime;
  private account:Session;
  private shared:UiRequest;
  private intents:DistributedUiIntent;
  private restored=new Map<string,string>();
  private recoveryNotify:((notice:UiRecoveryNotice)=>void)|null=null;
  private recoveryTimer?:ReturnType<typeof setTimeout>;
  private closed=new AbortController();
  private channel:TableSocialChannel|null=null;
  private notificationTail:Promise<void>=Promise.resolve();
  private enqueueNotification<T>(operation:()=>Promise<T>){
    const work=this.notificationTail.then(operation);
    this.notificationTail=work.then(()=>{},()=>{});
    return work;
  }
  private chatTail:Promise<void>=Promise.resolve();
  private profiles=new Map<string,{value:{user_id:string;display_name:string;username?:string|null;avatar_url?:string|null};until:number}>();
  private chatScopes=new Map<string,{room:string;match:string;seen:Set<string>;ready:boolean}>();
  private roomChatListeners=new Map<string,Set<(rows:any[])=>void>>();
  readonly observeChat=(path:string,listener:(rows:any[])=>void)=>{
    const listeners=this.roomChatListeners.get(path)??new Set();listeners.add(listener);this.roomChatListeners.set(path,listeners);
    return()=>{listeners.delete(listener);if(!listeners.size)this.roomChatListeners.delete(path);};
  };
  private ephemeralHistory=new Map<string,TableMessage[]>();
  deliverEphemeral(value:unknown){
    const event=value as TableMessage;
    if(event?.type!=='TABLE_CHAT_MESSAGE'||event.room_id!==this.selectedRoom||this.closed.signal.aborted)return;
    if(event.ephemeral&&(!Number.isFinite(event.expires_at)||event.expires_at!<=Date.now()))return;
    const current=this.ephemeralHistory.get(event.match_id)??[];
    if(current.some(row=>row.id===event.id))return;
    if(this.ephemeralHistory.size>=5&&!this.ephemeralHistory.has(event.match_id))this.ephemeralHistory.delete(this.ephemeralHistory.keys().next().value!);
    this.ephemeralHistory.set(event.match_id,[...current,event].slice(-100));
    this.channel?.receive(event);
  }
  constructor(root:DistributedRootRuntime,account:Session,shared:UiRequest) {
    this.root=root;this.account={...account};this.shared=shared;this.intents=new DistributedUiIntent(root.session);
    for(const slot of uiSlots) {
      const saved=root.session.commandSnapshot(slot)?.request;
      if(saved)this.restored.set(slot,saved.body.command_id);
    }
    this.request=async<T>(path:string,session:Session|null,body?:object,signal?:AbortSignal,method?:'DELETE'|'PATCH'):Promise<T>=>{
      if(this.closed.signal.aborted||!session||session.token!==this.account.token||session.user_id!==this.account.user_id)throw Error('API session has changed.');
      const abort=new AbortController(),cancel=()=>abort.abort();
      this.closed.signal.addEventListener('abort',cancel,{once:true});signal?.addEventListener('abort',cancel,{once:true});
      if(signal?.aborted)cancel();
      try {
        // The bell, destination polls and table dismissal share one durable slot.
        if(body && (path==='/notifications/read'||path==='/active-tables/discard')){
          return await this.enqueueNotification(async()=>{
            for(let attempt=0;;attempt++){
              if(abort.signal.aborted)throw Error('Action cancelled.');
              try {return await this.route(path,body,abort.signal,method);}
              catch(error){
                if(path!=='/notifications/read'||!(error instanceof JournalReadUnavailable)||attempt>=2)throw error;
                await new Promise(resolve=>setTimeout(resolve,500));
              }
            }
          }) as T;
        }
        return await this.route(path,body,abort.signal,method) as T;
      }
      catch(error){
        const saved=this.root.session.commandSnapshot('ui-table-control')?.request;
        if(body&&/^\/test-games\/[^/?]+$/.test(path)&&error instanceof GameRequestError)this.recoveryNotify?.({status:'rejected',message:error.message,command:'create-table',roomId:path.split('/')[2],commandId:saved?.body.command_id,context:error.detail});
        if(error instanceof DistributedRequestError){
          const failure=new ApiError(error.status,error.message);
          if(isRetryingRequest(error))markRetryingRequest(failure);
          throw failure;
        }throw error;}
      finally {this.closed.signal.removeEventListener('abort',cancel);signal?.removeEventListener('abort',cancel);}
    };
  }
  recover(notify:(notice:UiRecoveryNotice)=>void) {
    this.recoveryNotify=notify;
    const tick=async()=>{
      // Poll memory for work. The intent checks protected storage before sending.
      const creating=this.root.session.commandSnapshot('ui-table-control')?.request;
      if(creating?.body.command==='create-table'&&!this.intents.isActive('ui-table-control'))this.restored.set('ui-table-control',creating.body.command_id);
      for(const [slot,id] of this.restored) {
        if(this.closed.signal.aborted)return;
        if(this.intents.isActive(slot))continue;
        const saved=this.root.session.commandSnapshot(slot)?.request;
        if(!saved||saved.body.command_id!==id){this.restored.delete(slot);continue;}
        if(saved.body.command==='create-table' && this.tableCreationId?.(saved.target.room_id))continue;
        const {command_id,...body}=saved.body;
        try {
          let skipped:string[]|undefined;
          const resume=()=>this.intents.run(slot,saved.target,body,this.closed.signal,async(receipt)=>{
            if('outcome' in receipt)skipped=receipt.outcome?.skipped_invitee_names??receipt.outcome?.skipped_invitees??undefined;
            // Present a committed projection before retiring an offscreen intent.
            if(['conversation','room_chat','table_chat'].includes(saved.target.kind)&&['send-message','send-chat'].includes(body.command))
              await this.messages(saved.target,this.closed.signal);
            else if(saved.target.room_id) {
              try {await this.game(saved.target.room_id,'outcome' in receipt?receipt.outcome?.match_id??null:null,this.closed.signal);}
              catch(error){if(!(error instanceof DistributedRequestError)||![403,404].includes(error.status))throw error;}
            }
          });
          if(slot==='ui-notifications'){
            const resumed=await this.enqueueNotification(async()=>{
              // A foreground read may already have confirmed this command.
              if(this.root.session.commandSnapshot(slot)?.request?.body.command_id!==id)return false;
              await resume();
              return true;
            });
            if(!resumed){this.restored.delete(slot);continue;}
          }else await resume();
          notify({status:'accepted',command:body.command,commandId:id,roomId:saved.target.room_id,...(skipped?.length?{skipped}:{})});
          this.restored.delete(slot);
        } catch(error) {
          if(this.closed.signal.aborted)return;
          if(error instanceof GameRequestError) {
            notify({status:'rejected',message:error.message,command:body.command,commandId:id,roomId:saved.target.room_id,context:error.detail});this.restored.delete(slot);
          }
          // Transport uncertainty keeps the original journal and is retried.
        }
      }
      if(!this.closed.signal.aborted)this.recoveryTimer=setTimeout(()=>void tick(),1500);
    };
    void tick();
  }
  attachSocial(channel:TableSocialChannel) {
    this.channel=channel;
    channel.transport=async(type,match,payload,signal)=>{
      const room=this.selectedRoom;
      if(!room)throw Error('Open a table before using its chat.');
      if(this.root.ephemeralEnabled){
        const view=this.root.cachedGameView<LeaveView>(room,match)??await this.game(room,match,signal);
        const result:SocialAck={type:'TABLE_SOCIAL_ACK',room_id:room,match_id:match,command_id:'ephemeral',status:'accepted'};
        if(type==='TABLE_CHAT_HISTORY'){result.messages=this.ephemeralHistory.get(match)??[];return result;}
        const command_id=newCommandId();
        const response=await this.root.reads.ephemeral<{message:TableMessage|null}>({kind:'table',room_id:room,table_id:view.table_id},
          {command_id,command:type==='TABLE_POKE_SEND'?'send-reaction':'send-chat',match_id:match,
            expected_revision:view.table_revision,payload},signal);
        if(response.message){this.deliverEphemeral(response.message);result.message=response.message;}
        return result;
      }
      const view=await this.game(room,match,signal);
      const target={kind:'table_chat',room_id:room,table_id:view.table_id};
      const stream=await this.root.reads.open(target,signal);
      if(signal.aborted || this.closed.signal.aborted || room!==this.selectedRoom || view.match_id!==match)
        throw Error('Table changed during chat load.');
      // Rematches reuse the table lane, but the UI filters by match identity.
      let scope=this.chatScopes.get(stream.lane_id);
      if(!scope || scope.match!==match || scope.room!==room){
        scope={room,match,seen:new Set(),ready:false};
        this.chatScopes.set(stream.lane_id,scope);
      }
      const result:SocialAck={type:'TABLE_SOCIAL_ACK',room_id:room,match_id:match,command_id:'distributed',status:'accepted'};
      if(type==='TABLE_POKE_SEND')await this.tableRequest(room,'send-reaction',{match_id:match,...payload} as Payload,signal);
      else if(type==='TABLE_CHAT_SEND')result.message=await this.sendMessage(target,(payload as Payload).text,signal) as unknown as TableMessage;
      else result.messages=(await this.messages(target,signal)).map(r=>({...r,type:'TABLE_CHAT_MESSAGE',room_id:room,match_id:match}) as unknown as TableMessage);
      if(result.message)result.message={...result.message,type:'TABLE_CHAT_MESSAGE',room_id:room,match_id:match};
      for(const r of result.messages??(result.message?[result.message]:[]))scope.seen.add(r.id);
      scope.ready=true;
      return result;
    };
  }
  selectedRoom:string|null=null;
  deliverChat(lane:string,value:unknown) {
    const work=this.chatTail.catch(()=>{}).then(()=>this.deliverChatRows(lane,value));
    this.chatTail=work;return work;
  }
  private async deliverChatRows(lane:string,value:unknown) {
    const target=this.root.targetForLane(lane);
    if(target?.kind==='room_chat'&&Array.isArray(value)&&target.room_id){
      const rows=await this.chatRows(value,this.closed.signal);
      if(!this.closed.signal.aborted)for(const listener of this.roomChatListeners.get(`/rooms/${encodeURIComponent(target.room_id)}/chat`)??[])listener(rows);
    }
    const scope=this.chatScopes.get(lane);
    if(!scope||!scope.ready||!Array.isArray(value)||this.closed.signal.aborted)return;
    const lookup=this.profileLookup(this.closed.signal);
    for(const row of value) {
      if(scope.seen.has(row.id))continue;
      const player=await lookup(row.sender_id);
      if(this.closed.signal.aborted || this.chatScopes.get(lane)!==scope)return;
      scope.seen.add(row.id);
      if(scope.seen.size>10000)scope.seen.delete(scope.seen.values().next().value!);
      this.channel?.receive({...row,type:'TABLE_CHAT_MESSAGE',room_id:scope.room,match_id:scope.match,
        sender_name:player.display_name,sender_avatar_url:player.avatar_url,sent_at:Date.parse(String(row.sent_at))});
    }
  }
  close(){clearTimeout(this.recoveryTimer);this.closed.abort();if(this.channel)this.channel.transport=undefined;this.channel=null;this.chatScopes.clear();this.roomChatListeners.clear();this.ephemeralHistory.clear();}
  private async command(slot:string,target:CommandTarget,command:string,payload:Payload,signal:AbortSignal) {
    return this.intents.run(slot,target,{command,payload},signal,async()=>undefined);
  }
  async game(room:string,match:string|null,signal:AbortSignal,invalidate=true) {
    return this.root.readGameView<LeaveView & {status:string}>(room,match,signal,invalidate);
  }
  private pair(other:string):CommandTarget {
    const users=[this.account.user_id.replace(/^user-/,''),other.replace(/^user-/,'')].sort();
    return {kind:'conversation',user_low:users[0],user_high:users[1]};
  }
  private async player(user:string,signal:AbortSignal) {
    const cached=this.profiles.get(user);
    if(cached&&cached.until>Date.now())return cached.value;
    const value=await this.shared<{user_id:string;display_name:string;username?:string|null;avatar_url?:string|null}> (user===this.account.user_id?'/auth/me':`/players/${encodeURIComponent(user)}`,this.account,undefined,signal);
    if(signal.aborted)throw Error('Profile load cancelled.');
    if(this.profiles.size>=512)this.profiles.delete(this.profiles.keys().next().value!);
    this.profiles.set(user,{value,until:Date.now()+30000});return value;
  }
  // Share in-flight lookups only within one refresh. A cancelled screen must
  // never cancel another screen's request or cache a missing profile.
  private profileLookup(signal:AbortSignal) {
    const pending=new Map<string,ReturnType<OriginalUiApi['player']>>();
    return (user:unknown):ReturnType<OriginalUiApi['player']>=>{
      const id=typeof user==='string'?user:'';
      if(!id)return Promise.resolve({user_id:'',display_name:''});
      const existing=pending.get(id);
      if(existing)return existing;
      const profile=this.player(id,signal).catch(error=>{
        if(signal.aborted || error?.status===401)throw error;
        return {user_id:id,display_name:''};
      });
      pending.set(id,profile);
      return profile;
    };
  }
  private async invitations(table:boolean,signal:AbortSignal) {
    const inviter=this.profileLookup(signal);
    const items:any[]=[];let after:string|null=null;
    const seen=new Set<string>();
    for(let page=0;page<100;page++) {
      const result: {items:any[];next_table_id?:string|null;next_id?:string|null}=table?await this.root.reads.tableInvitations(after,signal):await this.root.reads.roomInvitations(after,signal);
      items.push(...result.items);
      const next:string|null=(table?result.next_table_id:result.next_id)??null;
      if(next===null)return Promise.all(items.map(async item=>({...item,inviter:await inviter(item.inviter_id)})));
      if(!next||seen.has(next))throw Error('Invalid invitation cursor.');
      seen.add(next);after=next;
    }
    throw Error('Invitation list exceeds the supported limit.');
  }
  private async inboxPages(signal:AbortSignal,pages:number,before:LegacyCursor|null=null) {
    const items:Array<{id:string;[key:string]:unknown}>=[];
    const seen=new Set<string>();
    for(let n=0;n<pages;n++){
      if(signal.aborted)throw Error('Inbox load cancelled.');
      const result=await this.root.reads.inbox(before,signal);
      items.push(...result.items);
      before=result.next_before;
      if(!before)break;
      if(!result.items.length || !before.id || !before.at || seen.has(before.id))throw Error('Invalid inbox cursor.');
      seen.add(before.id);
    }
    return {items,before};
  }
  private async notificationRows(signal:AbortSignal) {
    const recipient=await this.root.reads.recipient(signal);
    const [native,legacy]=await Promise.all([this.root.reads.history('social',recipient.lane_id,signal),this.root.reads.legacy('notifications',null,null,signal)]);
    return [...legacy.items,...native].filter(row=>['friend_accepted','friend_rejected','chat','poke','settlement_requested','settlement_accepted'].includes(String(row.kind)));
  }
  async messages(target:CommandTarget,signal:AbortSignal) {
    const lane=await this.root.reads.open(target,signal);
    let rows:Array<Record<string,unknown>>=await this.root.reads.history(target.kind==='conversation'?'social':'chat',lane.lane_id,signal);
    if(target.kind==='conversation') {
      const other='user-'+(target.user_low===this.account.user_id.replace(/^user-/,'')?target.user_high:target.user_low);
      const legacy=await this.root.reads.legacy('direct',other,null,signal);
      rows=[...legacy.items,...rows];
    }
    return this.chatRows(rows,signal);
  }
  private async chatRows<T extends Record<string,unknown>>(rows:T[],signal:AbortSignal){
    const lookup=this.profileLookup(signal);
    return Promise.all(rows.map(async row=>{
      const profile=row.sender_name?undefined:await lookup(row.sender_id);
      return {...row,sender_name:row.sender_name || profile?.display_name || '',
        sender_avatar_url:row.sender_avatar_url??profile?.avatar_url,sent_at:Date.parse(String(row.sent_at))};
    }));
  }
  async sendMessage(target:CommandTarget,text:Json,signal:AbortSignal,clientId?:string) {
    const primary=target.kind==='conversation'?'ui-direct-chat':target.kind==='table_chat'?'ui-table-chat':'ui-room-chat';
    const slots=[primary,...extraChatSlots];
    const slot=slots.find(name=>{
      const saved=this.root.session.commandSnapshot(name)?.request?.target;
      return saved && saved.kind===target.kind && (target.kind==='conversation'
        ? saved.user_low===target.user_low && saved.user_high===target.user_high
        : saved.room_id===target.room_id && saved.table_id===target.table_id);
    }) ?? slots.find(name=>!this.root.session.commandSnapshot(name)?.request);
    if(!slot)throw Error('Confirm the previous action before starting a different one.');
    try{return await this.intents.run(slot,target,
      {command:target.kind==='conversation'?'send-message':'send-chat',payload:{text}},signal,async(_receipt,request)=>{
        if(target.kind==='room_chat'&&this.root.pushViewsEnabled){
          const deadline=Date.now()+1000;
          while(!signal.aborted&&Date.now()<deadline){
            const pushed=this.root.cachedChat(target)?.find(row=>row.command_id===request.body.command_id);
            if(pushed)return (await this.chatRows([pushed],signal))[0];
            await new Promise<void>(resolve=>setTimeout(resolve,50));
          }
        }
        const rows=await this.messages(target,signal);
        const message=rows.find(r=>(r as any).command_id===request.body.command_id);
        if(!message)throw Error('Message accepted; waiting for its committed history.');
        return message;
      },clientId);
    }catch(error){
      const saved=this.root.session.command(slot).request;
      const preserveChatId=!!saved&&(!clientId||saved.body.command_id===clientId);
      const failure=error instanceof DistributedRequestError?new ApiError(error.status,error.message):error instanceof Error?error:new Error(String(error));
      throw Object.assign(failure,{preserveChatId});
    }
  }
  private async route(path:string,body:object|undefined,signal:AbortSignal,method?:string):Promise<unknown> {
    if(sharedPlatformPath(path,body,method)){const result=await this.shared(path,this.account,body,signal,method as 'DELETE'|'PATCH'|undefined);if(path==='/me/profile/avatar'&&method==='PATCH')this.profiles.delete(this.account.user_id);return result;}
    const url=new URL(path,'https://ui.invalid'), parts=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const data=JSON.parse(JSON.stringify(body??{})) as Payload, reads=this.root.reads;
    if(!body&&!method) {
      if(path==='/room-invitations')return this.invitations(false,signal);
      if(path==='/test-games/invitations')return this.invitations(true,signal);
      if(url.pathname==='/notifications/action'){
        const action=JSON.parse(url.searchParams.get('action')!) as NotificationAction;
        const previous=new Set(url.searchParams.getAll('seen'));
        try {return await actionIds(reads,action,signal,previous);}
        catch(error){if(!(error instanceof DistributedRequestError && error.status===404))throw error;}
        return null;
      }
      if(url.pathname==='/notifications/older'){
        const at=url.searchParams.get('at'),id=url.searchParams.get('id');
        if(!at||!id)throw Error('Missing inbox cursor.');
        return (await this.inboxPages(signal,Infinity,{at,id})).items.map(item=>item.id);
      }
      if(url.pathname==='/notifications'){
        const pages=Number(url.searchParams.get('pages')??1);
        if(!Number.isSafeInteger(pages)||pages<1)throw Error('Invalid inbox page count.');
        const paged=url.searchParams.has('pages');
        let inbox;
        if(paged){
          try {inbox=await this.inboxPages(signal,pages);}
          catch(error){if(!(error instanceof DistributedRequestError && error.status===404))throw error;}
        }
        const previews=new Map<string,Promise<any>>();
        const actorFor=this.profileLookup(signal);
        const items=await Promise.all((inbox?.items??await this.notificationRows(signal)).map(async row=>{
          const payload:Record<string,any>={...(row.payload && typeof row.payload==='object' && !Array.isArray(row.payload) ? row.payload : {})};
          if(payload.room_id){
            const room=String(payload.room_id);
            if(!previews.has(room))previews.set(room,this.root.reads.preview(room,signal).catch(()=>null));
            const preview=await previews.get(room);
            if(preview){payload.room_name=preview.name;payload.table_name=preview.tables?.find((table:any)=>(payload.table_id && table.table_id===payload.table_id) || (payload.match_id && table.match_id===payload.match_id))?.name;}
          }
          return {...row,payload,actor:await actorFor(row.actor_id),created_at:Date.parse(String(row.created_at))};
        }));
        return paged?{items,before:inbox?.before??null}:items;
      }
      if(parts[0]==='friends'&&parts[2]==='messages')return this.messages(this.pair(parts[1]),signal);
      if(parts[0]==='rooms'&&parts[2]==='chat')return this.messages({kind:'room_chat',room_id:parts[1]},signal);
      if(path==='/rooms')return reads.lobby(signal);
      if(path==='/memberships')return reads.activity('memberships',signal);
      if(path==='/active-tables')return reads.activity('active-tables',signal);
      if(parts[0]==='rooms'&&parts.length===2)return reads.preview(parts[1],signal);
      if(parts[0]==='rooms'&&parts[2]==='members')return reads.memberProfiles(parts[1],signal);
      if(parts[0]==='ledger'&&parts[1]==='rooms')return reads.pendingLedgerRooms(url.searchParams.get('after_room_id')??'',signal);
      if(parts[0]==='rooms'&&parts[2]==='ledger')return reads.ledger(parts[1],signal);
      if(parts[0]==='test-games'&&parts.length===2&&parts[1]!=='invitations')return this.game(parts[1],url.searchParams.get('match_id'),signal,false);
    }
    if(path==='/active-tables/discard'&&body) {
      const table=data.table_id??(await this.game(String(data.room_id),String(data.match_id),signal)).table_id;
      return this.command('ui-notifications',{kind:'recipient',recipient_id:this.account.user_id.replace(/^user-/,'')},
        'discard-table',{table_id:table,match_id:data.match_id},signal);
    }
    if(path==='/notifications/read'&&body) {
      const saved=this.root.session.command('ui-notifications').request;
      const confirmed=new Set<string>();
      if(saved?.body.command==='read-notifications'){
        await this.intents.run('ui-notifications',saved.target,saved.body,signal,async()=>undefined);
        if(Array.isArray(saved.body.payload.ids))saved.body.payload.ids.forEach(id=>confirmed.add(String(id)));
      }
      const ids=Array.isArray(data.ids) ? [...new Set(data.ids.map(String))].filter(id=>!confirmed.has(id)) : (await this.notificationRows(signal)).filter(r=>r.read!==true).map(r=>String(r.id));
      for(let offset=0;offset<ids.length;offset+=100)await this.command('ui-notifications',
        {kind:'recipient',recipient_id:this.account.user_id.replace(/^user-/,'')},'read-notifications',{ids:ids.slice(offset,offset+100)},signal);
      return;
    }
    if((parts[0]==='room-invitations'||parts[0]==='test-games'&&parts[1]==='invitations')&&body) {
      const table=parts[0]==='test-games',id=parts[table?2:1],accept=parts.at(-1)==='accept';
      const saved=this.root.session.command('ui-invitations').request;
      if(saved&&saved.body.payload.invitation_id===id&&saved.body.payload.accept===accept) {
        const {command_id,...body}=saved.body;
        return this.intents.run('ui-invitations',saved.target,body,signal,async()=>undefined);
      }
      // A lobby card already carries the exact recipient invitation target.
      // The server rechecks the invitation, recipient, match and room access.
      const hint=data.joinView;
      const invitation=table && accept && hint && typeof hint==='object' && !Array.isArray(hint)
        && hint.invitation_id===id && typeof hint.room_id==='string' && typeof hint.table_id==='string'
        && typeof hint.match_id==='string' && typeof hint.table_revision==='number' && Number.isSafeInteger(hint.table_revision)
        ? hint : (await this.invitations(table,signal)).find(row=>row.id===id);
      if(!invitation)throw Error('Invitation is no longer available.');
      if(!table)return this.command('ui-invitations',{kind:'room',room_id:invitation.room_id},'answer-room-invitation',{invitation_id:id,accept},signal);
      return this.intents.run('ui-invitations',{kind:'table',room_id:invitation.room_id,table_id:invitation.table_id},
        {command:'answer-table-invitation',match_id:invitation.match_id,expected_revision:invitation.table_revision,payload:{invitation_id:id,accept}},signal,async()=>undefined);
    }
    if(parts[0]==='rooms') {
      const room=parts[1],target={kind:'room',room_id:room};
      if(parts[2]==='chat'&&body)return this.sendMessage({kind:'room_chat',room_id:room},data.text,signal,typeof data.client_message_id==='string'?data.client_message_id:undefined);
      if(parts.length===2&&method==='PATCH')return this.command('ui-room-settings',target,'room-visibility',{visibility:data.visibility},signal);
      if(parts[2]==='invitations'&&body)return this.command('ui-room-settings',target,'invite-room',{recipients:data.invitees},signal);
      if(parts[2]==='ledger'&&parts[3]==='settlements'&&body) {
        const {idempotency_key,...payload}=data;
        const body=parts.length===4 ? {command:'create-settlement',payload}
          : {command:'settlement-action',payload:{batch_id:parts[4],transfer_id:parts[6],action:parts[7]}};
        const previous=this.root.session.command('ui-ledger').request;
        if(previous && !sameIntent(previous,target,body)){
          // A background status check may have confirmed the previous write
          // without releasing its slot. Finish that exact request first.
          await this.intents.run('ui-ledger',previous.target,previous.body,signal,async()=>undefined);
        }
        return this.intents.run('ui-ledger',target,body,signal,async()=>undefined);
      }
    }
    if(parts[0]==='test-games'&&parts[2]==='invitations'&&parts[3]==='eligibility')return reads.eligibility(parts[1],data.player_ids as string[],signal);
    if(parts[0]==='test-games'&&parts[1]!=='invitations') {
      const action=parts.slice(2).join('/');
      const result=await this.tableRequest(parts[1],action,data,signal);
      // The accepted command has already been retired. A closed match must
      // never redirect a seat or queue request to the room's default table.
      if(action==='table/next-match' && !result)throw new GameRequestError(410,'This table is no longer available.');
      if(action==='join'||action==='table/join-queue'){
        const board=result as {match_id?:string;status?:string}|null;
        if(!board?.match_id || board.status==='ended' || (data.match_id && board.match_id!==data.match_id))
          throw new GameRequestError(410,'This table is no longer available.');
      }
      return result;
    }
    if(parts[0]==='friends'&&body||parts[0]==='friends'&&method==='DELETE') {
      const other=parts[1]==='requests'?parts[2]:parts[1];
      if(parts.at(-1)==='messages')return this.sendMessage(this.pair(other),data.text,signal,typeof data.client_message_id==='string'?data.client_message_id:undefined);
      const pair=[this.account.user_id.replace(/^user-/,''),other.replace(/^user-/,'')].sort();
      return this.command('ui-friendship',{kind:'conversation',user_low:pair[0],user_high:pair[1]},
        method==='DELETE'?'remove-friend':parts.at(-1)==='accept'?'accept-friend':'request-friend',{},signal);
    }
    throw Error(`Distributed UI route is not connected: ${url.pathname}`);
  }
  private async afterTable(room:string,match:string|null|undefined,command:string,signal:AbortSignal,receipt?:DurableReceipt) {
    // Called after an accepted receipt: closure does not need the released
    // match projection, whose removal can race this response.
    if(command==='end')return {room_id:room,match_id:match,status:'ended',
      table:{phase:'ENDED',current_user:{can_leave_seat:false,can_abandon_match:false,is_in_active_match:false}}};
    if(command==='next-match'){
      // The room's default table may belong to another match. Only start
      // the exact replacement returned by the accepted table command.
      const outcome=receipt && 'outcome' in receipt ? receipt.outcome : undefined;
      if(!outcome?.match_id || !outcome.table_id || outcome.match_id===match)return null;
      try {
        const next=await this.game(room,outcome.match_id,signal);
        return next.match_id===outcome.match_id && next.table_id===outcome.table_id ? next : null;
      }catch(error){
        if(error instanceof DistributedRequestError && error.status===404)return null;
        throw error;
      }
    }
    if(!match)return this.game(room,null,signal);
    try {return await this.game(room,match,signal);}
    catch(error) {
      // The accepted intention can outlive its match; a missing projection does
      // not authorize submitting that intention a second time.
      if(error instanceof DistributedRequestError&&error.status===404){
        if(command==='join-seat'||command==='join-queue')return null;
        return this.game(room,null,signal);
      }
      throw error;
    }
  }
  private async finishDeparture(room:string,match:string|null|undefined,departing:boolean,signal:AbortSignal,result:Promise<unknown>) {
    try{return await result;}
    catch(error){
      // Only a definitive rejection may be reconciled with closure. Unknown
      // outcomes retain the original request, ID and receipt lookup.
      if(departing&&error instanceof GameRequestError&&error.status===409
        &&!this.root.session.command('ui-table-control').pending){
        const latest=await this.game(room,match??null,signal);
        if(latest.table.phase==='ENDED')return latest;
      }
      throw error;
    }
  }
  async tableRequest(room:string,action:string,data:Payload,signal:AbortSignal):Promise<unknown> {
    const departing=['end','table/end','leave','table/leave-seat','table/abandon','table/pause-seat'].includes(action);
    if(['poke','send-poke','send-reaction'].includes(action)&&this.root.ephemeralEnabled){
      const match=typeof data.match_id==='string'?data.match_id:null;
      const view=this.root.cachedGameView<LeaveView>(room,match)??await this.game(room,match,signal);
      const {match_id,...payload}=data;
      await this.root.reads.ephemeral({kind:'table',room_id:room,table_id:view.table_id},
        {command_id:newCommandId(),
          command:action==='send-reaction'?'send-reaction':'send-poke',match_id:view.match_id,
          expected_revision:view.table_revision,payload},signal);
      return view;
    }
    if(!action) {
      // Omit absent fields just as the persisted JSON does, so a retry compares equal.
      const payload:Payload={
        game_type:data.game_type,invitees:data.invitees??[],
        ...(data.player_count===undefined?{}:{capacity:data.player_count}),
        ...(data.name===undefined?{}:{name:data.name}),
        ...(data.card_theme===undefined?{}:{card_theme:data.card_theme}),
        ...(data.notify_room ? {notify_room:true} : {}),
      };
      const saved=this.root.session.command('ui-table-control').request;
      if(saved?.body.command==='create-table'&&saved.target.room_id===room) {
        if(saved.body.payload.replace_table_id) {
          payload.replace_table_id=saved.body.payload.replace_table_id;
          payload.replace_revision=saved.body.payload.replace_revision;
        }
      } else if(!saved && !data.newlyCreatedRoom) {
        const current=await this.game(room,null,signal) as LeaveView & {can_create_new_game?:boolean};
        if(current.can_create_new_game&&current.table?.current_user?.can_leave_seat) {
          payload.replace_table_id=current.table_id;payload.replace_revision=current.table_revision;
        }
      }
      // Preserve older journal IDs. New flows use their persisted ID even if the
      // app closes between releasing the command and clearing the workflow.
      const creationId=saved?.body.command_id ?? this.tableCreationId?.(room);
      return this.intents.run('ui-table-control',{kind:'room',room_id:room},{command:'create-table',payload},signal,async(receipt)=>{
        if(!('outcome' in receipt)||!receipt.outcome?.match_id)throw Error('Missing created match identity.');
        const game=await this.game(room,receipt.outcome.match_id,signal);
        this.recoveryNotify?.({status:'accepted',command:'create-table',commandId:receipt.command_id,roomId:room,skipped:receipt.outcome.skipped_invitee_names??receipt.outcome.skipped_invitees??[]});
        return {...game,skipped_invitees:receipt.outcome.skipped_invitees??[]};
      },creationId);
    }
    const saved=this.root.session.command('ui-table-control').request;
    // Local snapshot metadata never enters the command payload or journal.
    const joinView=data.joinView;
    if(action==='join')delete data.joinView;
    const alias:Record<string,string>={join:'join-seat',poke:'send-poke','next-deal':'NEXT_DEAL'};
    let intended=alias[action]??action.replace(/^table\//,'');
    if(action==='leave'&&saved&&['leave-seat','pause-seat','abandon','FOLD_AND_LEAVE'].includes(saved.body.command))intended=saved.body.command;
    if(saved&&saved.target.room_id===room&&saved.body.match_id===data.match_id&&saved.body.command===intended) {
      const {match_id,...payload}=data;
      const {command_id,...body}=saved.body;
      return this.finishDeparture(room,saved.body.match_id,departing,signal,
        this.intents.run('ui-table-control',saved.target,{...body,payload},signal,async receipt=>this.afterTable(room,saved.body.match_id,saved.body.command,signal,receipt)));
    }
    // join-seat permits an older committed revision for this same match.
    // The executor validates membership, match and current seat availability.
    if(action==='join' && !saved && joinView && typeof joinView==='object' && !Array.isArray(joinView)
        && joinView.room_id===room && typeof data.match_id==='string' && joinView.match_id===data.match_id
        && typeof joinView.table_id==='string' && joinView.table_id
        && typeof joinView.table_revision==='number' && Number.isSafeInteger(joinView.table_revision) && joinView.table_revision>=0){
      const {match_id,...payload}=data;
      return this.intents.run('ui-table-control',{kind:'table',room_id:room,table_id:joinView.table_id},
        {command:'join-seat',payload,match_id,expected_revision:joinView.table_revision},signal,
        async()=>this.afterTable(room,match_id,'join-seat',signal));
    }
    const view=await this.game(room,typeof data.match_id==='string'?data.match_id:null,signal);
    // Closure has already released the seats. An unresolved original request
    // must still resolve its receipt before departure can be considered done.
    if((action==='join'||action==='table/join-queue') && data.match_id && view.match_id!==data.match_id)
      throw new GameRequestError(410,'This table is no longer available.');
    if(departing&&!saved&&view.table.phase==='ENDED')return view;
    const {match_id,...payload}=data;
    let command=action.replace(/^table\//,''), game=false;
    const aliases:Record<string,string>={join:'join-seat',poke:'send-poke'};
    command=aliases[command]??command;
    if(action==='leave') {
      const user=view.table.current_user;
      if(['OPEN','COMPLETED','ENDED'].includes(view.table.phase)&&user.can_leave_seat)command='leave-seat';
      else if(view.table.phase==='STARTED'&&view.game_type==='callbreak'&&user.can_pause_match)command='pause-seat';
      else if(view.table.phase==='STARTED'&&['callbreak','hatterika'].includes(view.game_type)&&user.can_abandon_match)command='abandon';
      else if(view.table.phase==='STARTED'&&['marriage','flush'].includes(view.game_type)&&user.is_in_active_match){command='FOLD_AND_LEAVE';game=true;}
      else throw new GameRequestError(409,'Leaving is unavailable in the current table state.');
    }
    if(action==='next-deal'){command='NEXT_DEAL';game=true;}
    return this.finishDeparture(room,view.match_id,departing,signal,this.intents.run('ui-table-control',game?gameTarget(view):tableTarget(view),
      {command,payload,match_id:view.match_id,expected_revision:game?view.game?.revision:view.table_revision},signal,
      async receipt=>this.afterTable(room,view.match_id,command,signal,receipt)));
  }
}
