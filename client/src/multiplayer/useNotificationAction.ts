import {runtimeRequest} from './RuntimeRequests';
import {DistributedRequestError} from './DistributedHttpTransport';
import {useVisibleActivity} from '../components/useVisibleActivity';
import {DistributedUiIntent} from './DistributedUiIntent';
import type {DistributedRootRuntime} from './DistributedRoot';
import {useEffect} from 'react';
import {request} from './api';
import type {Session} from './session';
import {actionIds, matchesNotification, type ActionNotification, type NotificationAction} from './notificationActions';

const listeners=new Set<(session:Session,ids:string[])=>void>();
export function onNotificationsAcknowledged(listener:(session:Session,ids:string[])=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}

// Capture specific IDs so new or unrelated notifications are never cleared.
export async function acknowledgeNotificationAction(session:Session, action:NotificationAction, signal?:AbortSignal,seen?:Set<string>) {
  if(runtimeRequest(session)){
    const query=new URLSearchParams({action:JSON.stringify(action)});
    seen?.forEach(id=>query.append('seen',id));
    const scan=await request<{ids:string[];newest:string[]}|null>('/notifications/action?'+query,session,undefined,signal);
    if(scan){
      await acknowledgeNotificationIds(session,scan.ids,signal);
      seen?.clear();scan.newest.forEach(id=>seen?.add(id));
      return;
    }
  }
  const rows=await request<ActionNotification[]>('/notifications',session,undefined,signal);
  const ids=rows.filter(row=>matchesNotification(row,action)).map(row=>row.id);
  await acknowledgeNotificationIds(session,ids,signal);
}
export async function acknowledgeNotificationIds(session:Session,values:string[],signal?:AbortSignal){
  const ids=[...new Set(values)];
  for(let i=0;i<ids.length&&!signal?.aborted;i+=100){
    const batch=ids.slice(i,i+100);await request('/notifications/read',session,{ids:batch},signal);
    if(!signal?.aborted)for(const listener of listeners)listener(session,batch);
  }
}
const distributedIntents=new WeakMap<DistributedRootRuntime,DistributedUiIntent>();
export async function acknowledgeDistributedNotificationAction(root:DistributedRootRuntime,session:Session,action:NotificationAction,signal:AbortSignal,seen?:Set<string>){
  let scan;
  try {scan=await actionIds(root.reads,action,signal,seen);}
  catch(error){if(!(error instanceof DistributedRequestError && error.status===404))throw error;}
  let ids:string[];
  if(scan)ids=scan.ids;
  else {
  const recipient=await root.reads.recipient(signal);
  const rows=await root.reads.history('social',recipient.lane_id,signal);
  ids=rows.filter(row=>matchesNotification({id:row.id,kind:String(row.kind),read:row.read===true,payload:row.payload as ActionNotification['payload'],actor:{user_id:String(row.actor_id)}},action)).map(row=>String(row.id));
  }
  let intent=distributedIntents.get(root);if(!intent){intent=new DistributedUiIntent(root.session);distributedIntents.set(root,intent);}
  const target={kind:'recipient' as const,recipient_id:session.user_id.replace(/^user-/,'')};
  const saved=root.session.command('notification-actions').request;
  if(saved?.body.command==='read-notifications')await intent.run('notification-actions',saved.target,saved.body,signal,async()=>undefined);
  for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100);await intent.run('notification-actions',target,{command:'read-notifications',payload:{ids:batch}},signal,async()=>undefined);
    if(!signal.aborted)for(const listener of listeners)listener(session,batch);
  }
  seen?.clear();scan?.newest.forEach(id=>seen?.add(id));
}
export function useNotificationAction(session:Session, action:NotificationAction|null,root?:DistributedRootRuntime) {
  const visible=useVisibleActivity(!!action);
  const key=JSON.stringify(action);
  useEffect(()=>{
    if(!action || !visible)return;
    const seen=new Set<string>();
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{if(root)await acknowledgeDistributedNotificationAction(root,session,action!,controller.signal,seen);else await acknowledgeNotificationAction(session,action!,controller.signal,seen);}catch{/* Retry while the destination remains visible. */}
      if(!controller.signal.aborted)timer=setTimeout(poll,5000);
    }
    void poll();return()=>{controller.abort();clearTimeout(timer);};
  },[session.user_id,session.token,key,root,visible]);
}
