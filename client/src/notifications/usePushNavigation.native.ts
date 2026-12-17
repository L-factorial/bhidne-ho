import {useEffect,useRef} from 'react';
import * as Notifications from 'expo-notifications';
import {pushData,pushDestination} from './notificationDestination';
import type {Invitation} from '../multiplayer/invitations';
function tappedDestination(response:Notifications.NotificationResponse|null) {
  if(response?.actionIdentifier!==Notifications.DEFAULT_ACTION_IDENTIFIER)return null;
  const request=response.notification.request;
  const data=pushData(request);
  return pushDestination(data,String(data?.notification_id||request.identifier));
}

export function usePushNavigation(open:(target:Invitation)=>void){
  const latest=useRef(open);latest.current=open;
  useEffect(()=>{
    const seen=new Set<string>();
    let active=true,liveResponse=false;
    function consume(response:Notifications.NotificationResponse|null){
      if(!active||!response)return;
      const target=tappedDestination(response);
      const event=target?.eventId;
      if(!target||!event||seen.has(event))return;
      seen.add(event);if(seen.size>50)seen.delete(seen.values().next().value!);
      // Dismiss only this OS alert. Keep the response until navigation
      // completes so a signed-out recipient can finish signing in.
      const identifier=response.notification.request.identifier;
      if(identifier)void Notifications.dismissNotificationAsync(identifier).catch(()=>{});
      latest.current(target);
    }
    const listener=Notifications.addNotificationResponseReceivedListener(response=>{liveResponse=true;consume(response);});
    void Notifications.getLastNotificationResponseAsync().then(response=>{if(!liveResponse)consume(response);}).catch(()=>{});
    return()=>{active=false;listener.remove();};
  },[]);
  return (eventId?:string)=>{
    if(!eventId)return;
    try {
      const current=tappedDestination(Notifications.getLastNotificationResponse());
      if(current?.eventId===eventId)Notifications.clearLastNotificationResponse();
    } catch { /* A later launch can retry a retained destination. */ }
  };
}
