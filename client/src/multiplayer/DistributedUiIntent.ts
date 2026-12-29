import {canRetryRequest, markRetryingRequest} from './retryingRequest.ts';
import type { DistributedSession } from './DistributedSession.ts';
import type { CommandBody, CommandEnvelope, CommandTarget, DurableReceipt } from './DurableCommandClient.ts';
import { GameRequestError } from './PendingGameAction.ts';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value !== null && typeof value === 'object') return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as Record<string,unknown>)[k])).join(',')+'}';
  return JSON.stringify(value);
}
const intention = (r: CommandEnvelope) => ({target:r.target,command:r.body.command,match_id:r.body.match_id??null,payload:r.body.payload});
export function sameIntent(saved:CommandEnvelope,target:CommandTarget,body:Omit<CommandBody,'command_id'>){
  return canonical(intention(saved))===canonical(intention({target,body:{...body,command_id:saved.body.command_id}}));
}
function delay(signal: AbortSignal,ms=200) {
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(Error('Action wait cancelled.'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  });
}
// Screen requests use a bounded set of root-owned slots. Ambiguous outcomes keep
// their original target, payload, revision and ID, even after the screen unmounts.
export class DistributedUiIntent {
  private active = new Set<string>();
  isActive(slot:string) { return this.active.has(slot); }
  private session: Pick<DistributedSession<unknown>,'command'|'releaseCommand'>;
  constructor(session: Pick<DistributedSession<unknown>,'command'|'releaseCommand'>) { this.session=session; }
  async run<T>(slot: string,target: CommandTarget,body: Omit<CommandBody,'command_id'>,
    signal: AbortSignal, finish: (receipt:DurableReceipt,request:CommandEnvelope)=>Promise<T>, commandId?:string): Promise<T> {
    if (this.active.has(slot)) throw Error('This action is already being confirmed.');
    if(signal.aborted)throw Error('Action cancelled.');
    this.active.add(slot);
    let recoverable = false;
    try {
      const command=this.session.command(slot), saved=command.request;
      if(saved) {
        if(commandId && saved.body.command_id!==commandId)throw Error('Confirm the previous action before starting a different one.');
        if(!sameIntent(saved,target,body)) {
          throw Error('Confirm the previous action before starting a different one.');
        }
      } else if(!command.begin(target,body,commandId))throw Error('Action already pending.');
      recoverable = true;
      const deadline=Date.now()+30000;
      // Keep the original navigation awaiting its own command. Background
      // receipt recovery alone cannot open the table for this caller.
      const joining=body.command==='join-seat' || body.command==='join-queue'
        || (body.command==='answer-table-invitation' && body.payload.accept===true);
      const recoverTransient=async <R>(operation:()=>Promise<R>):Promise<R>=>{
        let pause=200;
        for(;;){
          try {return await operation();}
          catch(error){
            if((!joining && slot!=='ui-ledger') || signal.aborted || !command.request || Date.now()+pause>=deadline)throw error;
            if(!canRetryRequest(error))throw error;
            await delay(signal,pause);
            pause=Math.min(pause*2,2000);
          }
        }
      };
      const reconcile=()=>recoverTransient(async()=>{
        while(command.reconciling){await delay(signal);if(Date.now()>=deadline)throw Error('Waiting for confirmation. Retry to check the original action.');}
        return command.reconcile(signal);
      });
      let receipt=await reconcile();
      let firstCheck=['create-table','answer-table-invitation','join-seat','join-queue'].includes(body.command);
      while(receipt?.status==='pending'&&Date.now()<deadline) {
        await delay(signal,firstCheck?50:200);firstCheck=false;receipt=await reconcile();
      }
      if(signal.aborted)throw Error('Action cancelled.');
      if(!receipt||receipt.status==='pending')throw Error('Waiting for confirmation. Retry to check the original action.');
      if(receipt.status==='rejected') {
        this.session.releaseCommand(slot);
        throw new GameRequestError(409,receipt.outcome?.detail||'Action rejected.',receipt.outcome?.context??undefined);
      }
      // Once accepted, only retry loading the board, never the seat operation.
      const accepted=receipt;
      const result=await recoverTransient(()=>finish(accepted,command.request!));
      if(signal.aborted)throw Error('Action cancelled.');
      this.session.releaseCommand(slot);
      return result;
    } catch (error) {
      if (recoverable && !signal.aborted && this.session.command(slot).request
          && this.session.command(slot).latest?.status !== 'rejected') markRetryingRequest(error);
      throw error;
    } finally {this.active.delete(slot);}
  }
}
