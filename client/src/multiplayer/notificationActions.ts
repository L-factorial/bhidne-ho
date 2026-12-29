export type NotificationAction = {kind:'direct';otherUserId:string}|{kind:'table';roomId:string;matchId:string}|{kind:'room';roomId:string}|{kind:'friend';otherUserId:string};
export type ActionNotification = {id:string;kind:string;read:boolean;actor?:{user_id:string};payload?:{scope?:string;room_id?:string;match_id?:string}};
export function matchesNotification(row:ActionNotification, action:NotificationAction):boolean {
  if(row.read)return false;
  if(action.kind==='friend')return row.actor?.user_id===action.otherUserId && ['friend_request','friend_requested','friend_accepted','friend_rejected'].includes(row.kind);
  if(!['chat','poke'].includes(row.kind))return false;
  if(action.kind==='direct')return row.payload?.scope==='direct'&&row.actor?.user_id===action.otherUserId;
  if(row.payload?.scope==='direct'||row.payload?.room_id!==action.roomId)return false;
  return action.kind==='table'?row.payload?.match_id===action.matchId:!row.payload?.match_id;
}

// Scan older pages on entry. While the destination stays open, poll only
// the newest page unless a full page of new arrivals displaced the last one.
export async function actionIds(reads:Pick<import('./DistributedReadClient').DistributedReadClient,'inbox'>,
  action:NotificationAction,signal:AbortSignal,previous?:Set<string>){
  const ids:string[]=[],seen=new Set<string>(),newest=new Set<string>();
  let cursor:import('./DistributedReadClient').LegacyCursor|null=null;
  do {
    if(signal.aborted)throw Error('Notification scan cancelled.');
    const page:Pick<import('./DistributedReadClient').LegacyPage,'items'|'next_before'>=await reads.inbox(cursor,signal);
    for(const row of page.items){
      if(!cursor)newest.add(row.id);
      if(matchesNotification({id:row.id,kind:String(row.kind),read:row.read===true,
        payload:row.payload as ActionNotification['payload'],actor:{user_id:String(row.actor_id)}},action))ids.push(row.id);
    }
    if(previous && page.items.some(row=>previous.has(row.id)))break;
    cursor=page.next_before;
    if(cursor && (!page.items.length||seen.has(cursor.id)))throw Error('Invalid notification cursor.');
    if(cursor)seen.add(cursor.id);
  }while(cursor);
  return {ids,newest:[...newest]};
}
