import {canRetryRequest} from './retryingRequest.ts';
import { OriginalUiApi } from './OriginalUiApi.ts';
import { registerRuntimeRequests } from './RuntimeRequests.ts';
import type { UiRequest } from './RuntimeRequests.ts';
import { DistributedRootRuntime } from './DistributedRoot.ts';
import type { RootCallbacks } from './DistributedRoot.ts';
import { DistributedRoomActions, RoomActionPending, RoomActionRejected } from './DistributedRoomActions.ts';
import type { RecoveredRoomAction } from './DistributedRoomActions.ts';
import { OwnedSession } from './JournalOwner.ts';
import type { AcquireJournal, JournalOwner } from './JournalOwner.ts';
import type { RoomActions } from './RoomActions';
import type { Session } from './session';
import {newCommandId} from './DurableCommandClient.ts';
import type {Json} from './DurableCommandClient.ts';
import type {CommandJournal} from './CommandJournal.ts';
import {GameRequestError} from './PendingGameAction.ts';
import type {Room} from './session';
import type {CreationFeedback} from './creationProgress';

const roomSlot = 'original-room-actions';

// Authenticated owner for the original screens. Navigation changes may replace
// children, but never this owner or its command slots. Keep production activation
// separate until every original screen has a distributed adapter.
export class OriginalDistributedRuntime {
  private journal:CommandJournal;
  private flowRunning=false;
  private cancelRetry?:()=>void;
  get creationFlow(){return this.closed?null:this.journal.creationFlow;}
  get creationProgressSnapshot(){
    if(this.closed)return null;
    return {
      commands:['original-room-actions','ui-table-control'].map(slot=>this.root.session.commandSnapshot(slot)),
      flow:this.journal.creationFlowSnapshot,
      feedback:[...this.creationFeedback.values()],
    };
  }
  finishCreationFlow(){this.journal.saveCreationFlow(null);}
  readonly creationFeedback=new Map<string,CreationFeedback>();
  readonly root: DistributedRootRuntime;
  readonly roomActions: RoomActions;
  api: OriginalUiApi | null = null;
  private unregister: (()=>void) | null = null;
  private roomAdapter?: DistributedRoomActions;
  private get actions() {
    // A confirmed command can be released just as the device locks. Bind the
    // next slot only when needed so an interrupted read can be tried again.
    return this.roomAdapter ??= new DistributedRoomActions(this.account,this.root.session.command(roomSlot),30000);
  }
  private account: Session;
  private closed = false;
  private recovering: Promise<RecoveredRoomAction | null> | null = null;
  private recovered: RecoveredRoomAction | null = null;

  constructor(owner: JournalOwner, base: string, account: Session, callbacks: RootCallbacks,
    options: ConstructorParameters<typeof DistributedRootRuntime>[4] = {}) {
    this.account = {...account};
    this.journal=owner.journal;
    this.root = new DistributedRootRuntime(owner,base,account.token,{...callbacks,transient:payload=>{
      if((payload as {type?:string})?.type==='TABLE_CHAT_MESSAGE')this.api?.deliverEphemeral(payload);
      else callbacks.transient?.(payload);
    },install:(lane,view)=>{
      callbacks.install(lane,view);
      if(view.kind==='chat')void this.api?.deliverChat(lane,view.value).catch(error=>callbacks.error(lane,error));
    }},options);
    // Stable facade: acknowledging an observed outcome retires its slot, without
    // forcing existing screens to capture a disposed adapter.
    this.roomActions = {
      create: async (session,input) => {
        try {
          const result=await this.availableActions().create(session,input);
          const id=this.roomCommandId;
          if(id)this.acknowledgeRoomAction(id);
          this.clearCreationFeedback('room');
          return result;
        } catch(error) {
          if(error instanceof RoomActionRejected)this.recordCreationFeedback({id:this.roomCommandId??'room',kind:'room',error:error.message});
          throw error;
        }
      },
      enter: (session,room) => this.availableActions().enter(session,room),
      leave: (session,room) => this.availableActions().leave(session,room),
      remove: (session,room) => this.availableActions().remove(session,room),
    };
  }
  clearCreationFeedback(kind:'room'|'table') { for(const [id,item] of this.creationFeedback)if(item.kind===kind)this.creationFeedback.delete(id); }
  clearSeatConflict(room:string,match:string) {
    for(const [id,item] of this.creationFeedback)
      if(item.context?.room_id===room&&item.context.match_id===match)this.creationFeedback.delete(id);
  }
  recordCreationFeedback(item:CreationFeedback) {this.clearCreationFeedback(item.kind);this.creationFeedback.set(item.id,item);}
  async reservedTable(room:string,match:string,signal:AbortSignal) {
    if(!this.api)throw Error('Session is unavailable.');
    const [view,preview]=await Promise.all([
      this.api.request<import('../screens/LiveGameTable').RoomSnapshot & {match_id:string}>(`/test-games/${encodeURIComponent(room)}?match_id=${encodeURIComponent(match)}`,this.account,undefined,signal),
      this.api.request<{name:string}>(`/rooms/${encodeURIComponent(room)}`,this.account,undefined,signal),
    ]);
    return {...view,room_name:preview.name};
  }
  async leaveReservedTable(room:string,match:string,abandon=false) {
    if(!this.api)throw Error('Session is unavailable.');
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      // A stalled fetch can otherwise outlive the intent's receipt deadline.
      // Cancel the wait without retiring its journaled command: retry must
      // reconcile the same command ID, including a possibly accepted departure.
      return await Promise.race([
        this.api.request(`/test-games/${encodeURIComponent(room)}/${abandon?'table/abandon':'leave'}`,this.account,{match_id:match},controller.signal),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>{
          reject(Error('Waiting for confirmation. Retry to check the original action.'));
          controller.abort();
        },30000);}),
      ]);
    } finally {clearTimeout(timer);}
  }
  connectRequests(shared: UiRequest) {
    if (this.closed || this.api) throw Error('API runtime already connected or closed.');
    const api = new OriginalUiApi(this.root,this.account,shared);
    api.tableCreationId=roomId=>{
      const flow=this.journal.creationFlowSnapshot;
      return flow?.room?.room_id===roomId ? flow.id : undefined;
    };
    try { this.unregister = registerRuntimeRequests(this.account,api.request,api.observeChat); this.api=api;void this.resumeCreationFlow().catch(()=>{}); }
    catch (error) { api.close(); throw error; }
  }
  async createGame(room:Room|null,defaultName:string,payload:{[key:string]:Json},
    progress?: (room:Room|null, retrying:boolean)=>void) {
    if(this.creationFlow || this.recovered || this.recovering || this.root.session.command(roomSlot).pending
      || this.root.session.commandSnapshot('ui-table-control')?.request)throw new RoomActionPending();
    this.clearCreationFeedback('table');
    // Owners already belong to the room. Creation still checks access on the server.
    this.journal.saveCreationFlow({id:newCommandId(),room,defaultName,payload,
      ...(room?.creator_id===this.account.user_id ? {entered:true} : {})});
    return this.resumeCreationFlow(progress);
  }
  private async resumeCreationFlow(progress?: (room:Room|null, retrying:boolean)=>void) {
    if(this.flowRunning || !this.api || this.closed)return null;
    this.flowRunning=true;
    try {
      while(!this.closed) {
        let flow=this.journal.creationFlowSnapshot;
        if(!flow)return null;
        let room=flow.room as Room|null;
        const creatingRoom=!room;
        try {
          this.journal.check();
          if(!room){
            room=await this.actions.create(this.account,{name:flow.defaultName,visibility:'public',invitees:[]});
            // The catalog transaction also adds the creator to room_memberships.
            flow={...flow,room,entered:true};
            this.journal.saveCreationFlow(flow);
            progress?.(room,false);
          }
          // A restart may leave a confirmed room command between save and release.
          const saved=this.root.session.command(roomSlot).request;
          if(saved && (saved.body.command==='create-room' ||
            (flow.entered && saved.body.command==='enter-room' && saved.target.room_id===room.room_id))){
            await this.actions.recover(this.account);
            this.acknowledgeRoomAction(saved.body.command_id);
          }
          if(!flow.entered){
            await this.actions.enter(this.account,room.room_id);
            this.journal.saveCreationFlow({...flow,entered:true});
            if(this.roomCommandId)this.acknowledgeRoomAction(this.roomCommandId);
          }
          const result=await this.api.request<import('../screens/LiveGameTable').RoomSnapshot & {match_id:string}>(`/test-games/${encodeURIComponent(room.room_id)}`,this.account,{...flow.payload,newlyCreatedRoom:creatingRoom});
          if(this.closed)return null;
          this.finishCreationFlow();
          return {room,gameType:String(flow.payload.game_type),matchId:result.match_id,initialView:result};
        } catch(error) {
          if(this.closed)return null;
          if(error instanceof GameRequestError || error instanceof RoomActionRejected || !canRetryRequest(error)){
            if(!this.roomCommandId){this.roomAdapter?.dispose();this.roomAdapter=undefined;}
            const table=this.root.session.commandSnapshot('ui-table-control');
            if(table?.request?.body.command_id===flow.id && table.latest?.status==='accepted')
              this.root.session.releaseCommand('ui-table-control');
            if(error instanceof RoomActionRejected && this.roomCommandId)this.acknowledgeRoomAction(this.roomCommandId);
            this.recordCreationFeedback({id:flow.id,kind:'table',roomId:room?.room_id,error:error instanceof Error?error.message:String(error),context:error instanceof GameRequestError || error instanceof RoomActionRejected?error.detail:undefined});
            this.finishCreationFlow();
            throw error;
          }
          // Keep the original caller attached while the journal resolves a lost response.
          progress?.(room,true);
          await new Promise<void>(resolve=>{
            const timer=setTimeout(resolve,1500);
            this.cancelRetry=()=>{clearTimeout(timer);resolve();};
          });
          this.cancelRetry=undefined;
        }
      }
      return null;
    } finally {this.flowRunning=false;}
  }
  private availableActions() {
    if (this.closed) throw Error('Authenticated runtime closed.');
    if (this.creationFlow || this.recovered || this.recovering) throw new RoomActionPending();
    return this.actions;
  }
  get roomCommandId() { return this.root.session.commandSnapshot(roomSlot)?.request?.body.command_id ?? null; }
  get creationInProgress() { return !!this.journal.creationFlowSnapshot; }
  recoverRoomAction(): Promise<RecoveredRoomAction | null> {
    if (this.closed) return Promise.reject(Error('Authenticated runtime closed.'));
    if (this.recovered) return Promise.resolve(structuredClone(this.recovered));
    if (this.recovering) return this.recovering;
    if (!this.roomCommandId) return Promise.resolve(null);
    this.recovering = this.actions.recover(this.account).then(result => {
      if (this.closed) throw Error('Authenticated runtime closed.');
      this.recovered = result;
      return structuredClone(result);
    }).finally(() => { this.recovering = null; });
    return this.recovering;
  }
  // Call ONLY after persisting the recovered navigation/error in the original
  // session. A lost response or pending result can never be acknowledged away.
  acknowledgeRoomAction(commandId: string) {
    if (this.closed || this.recovering) throw Error('Room recovery is not ready.');
    const command = this.root.session.command(roomSlot);
    if (command.request?.body.command_id !== commandId || command.pending || !command.latest) {
      throw Error('Room action is not confirmed.');
    }
    if (!this.root.session.releaseCommand(roomSlot)) throw Error('Room action is not confirmed.');
    this.roomAdapter?.dispose();
    this.roomAdapter = undefined;
    this.recovered = null;
  }
  close() {
    if (this.closed) return;
    this.closed = true;this.cancelRetry?.();
    this.unregister?.(); this.api?.close(); this.api=null;
    this.roomAdapter?.dispose(); this.root.close(); this.recovered = null;
  }
}

// Account/token changes close the previous runtime before releasing its exclusive
// journal lock. An acquisition completing after logout is discarded by OwnedSession.
export function originalDistributedOwner(acquire: AcquireJournal) {
  return new OwnedSession<OriginalDistributedRuntime>(acquire);
}
