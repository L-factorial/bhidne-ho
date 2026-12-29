import {ActivityLine} from './ActivityLine';
import {useVisibleActivity} from './useVisibleActivity';
import {useOutgoingChat} from './useOutgoingChat';
import {runtimeRequest} from '../multiplayer/RuntimeRequests';
import {useChatScroll} from './useChatScroll';
import {useFreshSoundEvents} from '../notifications/useFreshSoundEvents';
import {useForegroundSound} from '../notifications/useForegroundSound';
import type {DistributedRootRuntime} from '../multiplayer/DistributedRoot';
import {useNotificationAction, acknowledgeNotificationAction, acknowledgeDistributedNotificationAction} from '../multiplayer/useNotificationAction';
import {ChatTableSeparator} from './ChatTableSeparator';
import { OnlinePeopleStrip } from './OnlinePeopleStrip';
import {AppText as Text} from './AppText';
import { Ionicons } from '@expo/vector-icons';
import { PlayerAvatar } from './PlayerAvatar';
import { ContextMenu, MenuAction } from './ContextMenu';
import { ChatMessage } from './ChatMessage';
import { preserveRemovals } from './moderation/messages';
import { CommunityRulesEntry, useCommunityRulesGate } from './moderation/CommunityRules';
import { ReportButton } from './Moderation';
import { BlockPlayerButton, useBlocking } from './PlayerBlocking';
import { retryingError, playerError } from '../multiplayer/playerError.ts';
import { ui, uiLabel } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { visualStates, radii, gameControlFinish, gamePanelFinish, typography, fonts, useTheme, useThemedStyles, type ThemeColors } from '../theme';
import { FormInput } from './FormInput';
import { RoomSheet } from './RoomSheet';
import { ChatComposer } from './ChatComposer';
import { FormFooter } from './FormFooter';
import { useEffect, useRef, useState } from 'react';
import { chatDayLabel, localChatDay } from '../chatDates';
import type { ReactNode } from 'react';
import {Pressable, ScrollView, StyleSheet, View, Text as NativeText} from 'react-native';
import { request } from '../multiplayer/api';
import type { Session } from '../multiplayer/session';

type Player = { user_id: string; display_name: string; username?: string | null; avatar_url?: string | null };
type Snapshot = { online_friend_ids?: string[] | null; friends: Player[]; incoming: Player[]; outgoing: Player[] };
export type Message = { id: string; sender_id: string; sender_avatar_url?: string | null; recipient_id: string; text: string; removed?: boolean; sent_at: number };
type Conversation = Pick<Message,'id'|'sender_id'|'text'|'removed'|'sent_at'> & {user_id:string};
const empty: Snapshot = { friends: [], incoming: [], outgoing: [] };
const label = (player: Player) => player.display_name || player.username || ui("common.player");

export type FriendsTransport = {
  notificationRoot?: DistributedRootRuntime;
  history(other: string, signal: AbortSignal): Promise<Message[]>;
  mutate(other: string, action: 'request-friend'|'accept-friend'|'remove-friend'): Promise<void>;
  send(other: string, text: string): Promise<void>; busy: boolean; error: string;
  sent?: {id:string;recipient:string;text:string};
};
export function FriendsPanel({ active=true, session, transport, onlineOnly = false, initialPlayerId, initialFriendId, initialRequestId, onInitialOpen, friendLimit }: { active?:boolean; friendLimit?:number; initialFriendId?:string; initialRequestId?:string; onInitialOpen?:()=>void; initialPlayerId?:string; session: Session; transport?: FriendsTransport; onlineOnly?: boolean }) {
  useUiLanguage();
  const visibleActivity=useVisibleActivity(active);
  const [refreshing,setRefreshing]=useState(false);
  const {play:playSound}=useForegroundSound();
  const freshMessages=useFreshSoundEvents(session.token);
  const blocking = useBlocking(session);
  const rules = useCommunityRulesGate(session);
  const [expandedFriends,setExpandedFriends]=useState(false);
  useEffect(()=>setExpandedFriends(false),[session.token,onlineOnly]);
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [conversations,setConversations]=useState<Conversation[]>([]);
  const [conversationsLoaded,setConversationsLoaded]=useState(false);
  const [conversationError,setConversationError]=useState('');
  const [friendsLoaded,setFriendsLoaded]=useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [friendQuery,setFriendQuery]=useState('');
  const [viewedConversation,setViewedConversation]=useState<string|null>(null);
  const [query, setQuery] = useState(''), [results, setResults] = useState<Player[]>([]);
  const [selected, setSelected] = useState<Player | null>(null);
  const [chatNow, setChatNow] = useState(Date.now);
  useEffect(() => {
    if (!selected||!visibleActivity) return;
    setChatNow(Date.now());
    const timer = setInterval(() => setChatNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [selected?.user_id,visibleActivity]);
  const histories=useRef(new Map<string,Message[]>());
  const [messages, setMessages] = useState<Message[]>([]);
  const outgoing=useOutgoingChat<Message>(session.token);
  const visibleMessages=outgoing.rows(selected?.user_id??'',messages);
  const [firstUnread,setFirstUnread]=useState<string>();
  const chatScroll=useChatScroll(`${session.token}:${selected?.user_id??''}:${initialRequestId??''}`,visibleMessages.at(-1),session.user_id,firstUnread);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = selected ? drafts[selected.user_id] || '' : '';
  const selectedId = useRef<string | null>(null); selectedId.current = selected?.user_id ?? null;
  const [localBusy, setBusy] = useState(false), [localError, setError] = useState('');
  const busy=localBusy||!!transport?.busy, error=transport?.error||localError;
  const sending = useRef(false);
  const [sendError, setSendError] = useState('');
  const [historyPending,setHistoryPending]=useState(false);
  const [openingPlayer,setOpeningPlayer]=useState<string|null>(null);
  function openConversation(player:Player){
    const cached=histories.current.get(player.user_id);
    const preview=conversations.find(row=>row.user_id===player.user_id);
    const initial=cached??(preview?[{...preview,recipient_id:preview.sender_id===session.user_id?player.user_id:session.user_id}]:[]);
    setMessages(initial);setViewedConversation(null);setHistoryPending(true);setSendError('');setSelected(player);
  }
  async function startConversation(player:Player){
    setOpeningPlayer(player.user_id);
    try{await rules.run(()=>openConversation(player));}finally{setOpeningPlayer(current=>current===player.user_id?null:current);}
  }
  useEffect(()=>{
    const sent=transport?.sent;
    if(sent)setDrafts(current=>current[sent.recipient]===sent.text?{...current,[sent.recipient]:''}:current);
  },[transport?.sent?.id]);

  const initialOpened=useRef(onInitialOpen);initialOpened.current=onInitialOpen;
  const [initialAttempt,setInitialAttempt]=useState(0),[initialError,setInitialError]=useState('');
  useEffect(()=>{
    if(!initialPlayerId||!visibleActivity)return;
    setInitialError('');
    const controller=new AbortController();
    void request<Snapshot>('/friends?include_presence=true',session,undefined,controller.signal).then(value=>{
      if(controller.signal.aborted)return;
      setSnapshot(value);
      const player=value.friends.find(friend=>friend.user_id===initialPlayerId);
      if(!player){setInitialError(ui('feedback.notification_chat_unavailable'));return;}
      void rules.run(()=>{if(!controller.signal.aborted){openConversation(player);initialOpened.current?.();}});
    }).catch(failure=>{if(!controller.signal.aborted)setInitialError(playerError(failure));});
    return()=>controller.abort();
  },[initialPlayerId,initialRequestId,initialAttempt,session.token,visibleActivity]);
  async function refresh(signal?: AbortSignal) {
    // Independent reads start together; either can render without waiting for the other.
    const conversationsRead=onlineOnly?request<Conversation[]>('/friends/conversations',session,undefined,signal).then(rows=>{
      if(!signal?.aborted){setConversations(rows);setConversationsLoaded(true);setConversationError('');}
    }).catch(failure=>{if(!signal?.aborted)setConversationError(retryingError(failure,ui('social.conversations_unavailable')));}):Promise.resolve();
    let value:Snapshot;
    try {
      value=await request<Snapshot>('/friends?include_presence=true',session,undefined,signal);
      if(!signal?.aborted){
        setSnapshot(value);setFriendsLoaded(true);
        for(const id of histories.current.keys())if(!value.friends.some(friend=>friend.user_id===id))histories.current.delete(id);
        setSelected(current=>current&&!value.friends.some(friend=>friend.user_id===current.user_id)?null:current);
      }
    } finally {await conversationsRead;}
    return value;
  }
  useEffect(() => {
    if(!visibleActivity)return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      setRefreshing(true);
      try { await refresh(controller.signal); if (!controller.signal.aborted) setError(''); }
      catch (failure) { if (!controller.signal.aborted) { setSnapshot(current => ({...current, online_friend_ids: []})); setError(retryingError(failure, ui("feedback.could_not_load_friends"))); } }
      finally { if (!controller.signal.aborted) {setRefreshing(false);timer = setTimeout(poll, 3000);} }
    }
    void poll(); return () => { controller.abort(); clearTimeout(timer); };
  }, [session.token, onlineOnly, blocking.revision,visibleActivity]);
  useEffect(() => {
    if (!selected) { setMessages([]);setViewedConversation(null);setHistoryPending(false); return; }
    if(!visibleActivity){setViewedConversation(null);return;}
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    let soundHistoryLoaded=false;
    setFirstUnread(undefined);
    async function poll() {
      try {
        const unreadRead=initialPlayerId===selected!.user_id&&!soundHistoryLoaded
          ? request<{kind:string;read:boolean;actor?:{user_id:string};payload?:{scope?:string;source_id?:string}}[]>('/notifications',session,undefined,controller.signal).catch(()=>[]) : Promise.resolve([]);
        const value = await (transport ? transport.history(selected!.user_id, controller.signal) : request<Message[]>(`/friends/${encodeURIComponent(selected!.user_id)}/messages`, session, undefined, controller.signal));
        const unread=await unreadRead;
        if (!controller.signal.aborted) {
          setHistoryPending(false);
          const freshIds=freshMessages(value.map(message=>`${selected!.user_id}:${message.id}`),!soundHistoryLoaded);
          if(!soundHistoryLoaded){
            const ids=new Set(unread.filter(n=>!n.read&&n.kind==='chat'&&n.actor?.user_id===selected!.user_id&&n.payload?.scope==='direct').map(n=>n.payload?.source_id));
            setFirstUnread(value.find(m=>ids.has(m.id))?.id);
          }
          soundHistoryLoaded=true;
          const fresh=value.filter(message=>freshIds.includes(`${selected!.user_id}:${message.id}`)&&message.sender_id!==session.user_id);
          if(fresh?.length)playSound('chat',`chat:${fresh.at(-1)!.id}`);
          const rows=preserveRemovals(histories.current.get(selected!.user_id)??[],value);
          histories.current.delete(selected!.user_id);histories.current.set(selected!.user_id,rows);
          while(histories.current.size>8)histories.current.delete(histories.current.keys().next().value!);
          setMessages(current=>preserveRemovals(current,rows));setViewedConversation(selected!.user_id); setError(''); }
      } catch (failure) { if (!controller.signal.aborted) {setHistoryPending(false);setError(retryingError(failure, ui("feedback.could_not_load_messages")));} }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, 1500); }
    }
    void poll(); return () => { controller.abort(); clearTimeout(timer); };
  }, [selected?.user_id, session.token, transport?.history,initialRequestId,visibleActivity]);

  async function search() {
    if (query.trim().length < 2 || busy) return;
    setBusy(true); setError('');
    try { setResults(await request<Player[]>(`/players/search?q=${encodeURIComponent(query.trim())}`, session)); }
    catch (failure) { setError(playerError(failure, ui("feedback.could_not_search_players"))); }
    finally { setBusy(false); }
  }
  async function mutate(other: string, action: 'request-friend'|'accept-friend'|'remove-friend') {
    const method = action === 'remove-friend' ? 'DELETE' : undefined;
    const path = method ? `/friends/${encodeURIComponent(other)}` : `/friends/requests/${encodeURIComponent(other)}${action === 'accept-friend' ? '/accept' : ''}`;
    if (busy) return;
    setBusy(true); setError('');
    try { if (transport) await transport.mutate(other, action); else await request(path, session, method ? undefined : {}, undefined, method); await refresh(); await (transport?.notificationRoot ? acknowledgeDistributedNotificationAction(transport.notificationRoot,session,{kind:'friend',otherUserId:other},new AbortController().signal) : acknowledgeNotificationAction(session,{kind:'friend',otherUserId:other})).catch(()=>{}); }
    catch (failure) { setError(playerError(failure, ui("feedback.could_not_update_friendship"))); }
    finally { setBusy(false); }
  }
  async function send() {
    if (!selected || outgoing.blockedFor(selected.user_id) || busy || sending.current || !draft.trim() || Array.from(draft).length > 500) return;
    const recipientId = selected.user_id, submitted = draft;
    if(!transport){
      let durable=false;
      try{durable=!!runtimeRequest(session);}catch(failure){setSendError(playerError(failure,ui('feedback.could_not_send_message')));return;}
      const accepted=outgoing.send(recipientId,{sender_id:session.user_id,recipient_id:recipientId,text:submitted},
        (id,text)=>request<Message>(`/friends/${encodeURIComponent(recipientId)}/messages`,session,{text,...(durable?{client_message_id:id}:{})}),durable);
      if(accepted){setDrafts(current=>({...current,[recipientId]:''}));setSendError('');chatScroll.showLatest();}
      return;
    }
    sending.current = true; setBusy(true); setSendError('');
    try {
      const message = transport ? (await transport.send(recipientId, submitted), null) : await request<Message>(`/friends/${encodeURIComponent(recipientId)}/messages`, session, { text: submitted });
      if (message && selectedId.current === recipientId) setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message]);
      if(selectedId.current===recipientId)chatScroll.showLatest();
      setDrafts(current => current[recipientId] === submitted ? { ...current, [recipientId]: '' } : current);
    } catch (failure) { if (selectedId.current === recipientId) setSendError(playerError(failure, ui("feedback.could_not_send_message"))); }
    finally { sending.current = false; setBusy(false); }
  }
  useNotificationAction(session, visibleActivity && initialFriendId&&friendsLoaded?{kind:'friend',otherUserId:initialFriendId}:null,transport?.notificationRoot);
  useNotificationAction(session, visibleActivity && selected && viewedConversation===selected.user_id ? {kind:'direct',otherUserId:selected.user_id} : null,transport?.notificationRoot);
  const available = !!selected && snapshot.friends.some(friend=>friend.user_id===selected.user_id);
  const visibleFriends = onlineOnly ? snapshot.friends.filter(player => snapshot.online_friend_ids?.includes(player.user_id)) : snapshot.friends;
  const friendSearch = friendQuery.trim().toLocaleLowerCase();
  const matchingFriends = snapshot.friends.filter(friend=>[friend.display_name,friend.username].some(value=>value?.toLocaleLowerCase().includes(friendSearch)));
  const conversationRows = friendSearch
    ? matchingFriends.map(friend=>({user_id:friend.user_id,message:conversations.find(item=>item.user_id===friend.user_id)}))
    : conversations.map(message=>({user_id:message.user_id,message}));
  const related = new Set([...snapshot.friends, ...snapshot.incoming, ...snapshot.outgoing].map(player => player.user_id));
  const row = (player: Player, action: ReactNode) => <View key={player.user_id} style={[styles.row,initialFriendId===player.user_id&&{borderWidth:2,borderColor:colors.accent}]}>
    <PlayerAvatar uri={player.avatar_url || undefined} />
    <View style={{ flex: 1, minWidth:60 }}><Text numberOfLines={1} style={styles.name}>{label(player)}</Text>
      {!!player.username && <Text style={styles.detail}>@{player.username}</Text>}
      {snapshot.online_friend_ids?.includes(player.user_id) && <View style={{flexDirection:'row',alignItems:'center',gap:5}}><View style={{width:7,height:7,borderRadius:4,backgroundColor:colors.success}}/><Text style={styles.detail}>{ui('common.online')}</Text></View>}
    </View>{action}
    {(blocking.reporting || blocking.enabled || snapshot.friends.some(f=>f.user_id===player.user_id)) && player.user_id!==session.user_id &&
      <ReportButton session={session} enabled={blocking.reporting} player={{user_id:player.user_id,display_name:label(player)}} renderTrigger={report=>
        <BlockPlayerButton session={session} enabled={blocking.enabled} player={{user_id:player.user_id,display_name:label(player)}} onBlocked={()=>{histories.current.delete(player.user_id);setResults(current=>current.filter(p=>p.user_id!==player.user_id));setSelected(null);setMessages([]);}} renderTrigger={block=>
          <ContextMenu label={`${ui('common.player_actions')} · ${label(player)}`}>{close=><>
            {blocking.reporting && <MenuAction label={`⚑ ${ui('moderation.report_player')}`} onPress={()=>{close();report();}}/>}
            {blocking.enabled && <MenuAction label={`⊘ ${ui('safety.confirm')}`} onPress={()=>{close();block();}}/>}
            {snapshot.friends.some(f=>f.user_id===player.user_id) && <View style={{borderTopWidth:1,borderColor:colors.border}}><MenuAction danger disabled={busy} label={ui('common.remove_friend')} onPress={()=>{close();void mutate(player.user_id,'remove-friend');}}/></View>}
          </>}</ContextMenu>}/>} />}

  </View>;

  return <View style={styles.panel}>
    {(refreshing||!!openingPlayer)&&<ActivityLine placement="overlay"/>}
    <View style={{paddingVertical:8,borderBottomWidth:1,borderColor:colors.border}}><Text accessibilityRole="header" style={[styles.title,onlineOnly&&{textAlign:'center'}]}>{onlineOnly ? ui("social.lobby_chat") : ui("common.friends")}</Text></View>
    {!onlineOnly && <Text style={styles.detail}>{ui("social.friends_help")}</Text>}
    {!!initialPlayerId&&!!initialError&&<><Text accessibilityRole="alert" style={styles.error}>{initialError}</Text><Pressable accessibilityRole="button" onPress={()=>{setInitialError('');setInitialAttempt(v=>v+1);}}><Text style={styles.link}>{ui('rooms.retry_invitation')}</Text></Pressable></>}
    {!onlineOnly && <>
    <View style={styles.searchRow}>
      <View style={styles.searchField}><Ionicons name="search-outline" size={20} color={colors.textMuted}/><FormInput accessibilityLabel={ui("social.find_players")} value={query} onChangeText={setQuery} maxLength={50}
        autoCapitalize="none" placeholder={ui("social.username_or_display_name")} placeholderTextColor={colors.textMuted}
        returnKeyType="search" onSubmitEditing={() => void search()} style={styles.input} /></View>
      <Pressable accessibilityRole="button" disabled={busy || query.trim().length < 2} onPress={() => void search()} style={[styles.button, (busy || query.trim().length < 2) && styles.disabled]}><Text style={styles.buttonText}>{ui("common.search")}</Text></Pressable>
    </View>
    {!!results.length && <View style={styles.sectionHeading}><Text style={styles.heading}>{ui('common.search_results')}</Text><Text style={styles.count}>{results.length}</Text></View>}
    {results.map(player => row(player, related.has(player.user_id)
      ? <Text style={styles.detail}>{ui("social.already_connected")}</Text>
      : <Pressable accessibilityRole="button" accessibilityLabel={ui('social.add_friend')} disabled={busy} onPress={() => void mutate(player.user_id, 'request-friend')} style={styles.smallButton}><View style={{flexDirection:'row',alignItems:'center',gap:5}}><Ionicons name="person-add-outline" size={17} color={colors.accent}/><Text style={styles.link}>{ui("social.add_friend")}</Text></View></Pressable>))}

    {!!snapshot.incoming.length && <><Text style={styles.heading}>{ui("social.requests_received")}</Text>{snapshot.incoming.map(player => row(player, <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={() => void mutate(player.user_id, 'accept-friend')} disabled={busy} style={styles.smallButton}><Text style={styles.link}>{ui("common.accept")}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => void mutate(player.user_id, 'remove-friend')} style={styles.linkButton}><Text style={styles.link}>{ui("common.decline")}</Text></Pressable>
    </View>))}</>}
    {!!snapshot.outgoing.length && <><Text style={styles.heading}>{ui("social.requests_sent")}</Text>{snapshot.outgoing.map(player => row(player,
      <Pressable accessibilityRole="button" onPress={() => void mutate(player.user_id, 'remove-friend')} style={styles.linkButton}><Text style={styles.link}>{ui("common.cancel")}</Text></Pressable>))}</>}
    </>}
    {onlineOnly ? <>
      <View style={styles.sectionHeading}><Text style={styles.heading}>{ui('social.online_friends')}</Text><Text style={styles.count}>{visibleFriends.length}</Text></View>
      {!visibleFriends.length ? friendsLoaded&&<Text style={styles.detail}>{ui('social.no_online_friends')}</Text> : <OnlinePeopleStrip people={visibleFriends} onlineIds={snapshot.online_friend_ids || []} onPress={player=>void startConversation(player)}/>}
      <ChatTableSeparator/>
      <View style={{flexDirection:'row',alignItems:'center',gap:20}}><Text accessibilityRole="header" style={styles.heading}>{ui('social.conversations')}</Text>
        <View style={styles.searchField}><Ionicons name="search-outline" size={16} color={colors.textMuted}/><FormInput testID="chat-friend-search" accessibilityLabel={ui('social.searching_friends')} placeholder={ui('social.searching_friends')} placeholderTextColor={colors.textMuted} value={friendQuery} onChangeText={setFriendQuery} maxLength={50} autoCapitalize="none" style={[styles.input,{padding:8,fontSize:12}]}/></View>
      </View>
      {!!conversationError && <Text activity accessibilityRole="alert" style={styles.error}>{conversationError}</Text>}
      {friendsLoaded && conversationsLoaded && !friendQuery.trim() && !conversationError && !conversations.length && <Text style={styles.detail}>{ui('social.no_conversations')}</Text>}
      {!!friendSearch && !matchingFriends.length && <Text style={styles.detail}>{ui('social.no_matching_friends')}</Text>}
      <View testID="chat-conversations" style={{gap:10}}>{conversationRows.map(({user_id,message})=>{
        const player=snapshot.friends.find(friend=>friend.user_id===user_id);
        if(!player)return null;
        const online=!!snapshot.online_friend_ids?.includes(player.user_id);
        return <Pressable key={player.user_id} accessibilityRole="button" accessibilityLabel={ui('social.chat_with_player',{player:label(player)})}
          onPress={()=>void startConversation(player)}
          style={{flexDirection:'row',alignItems:'center',gap:12,padding:14,minHeight:86,borderRadius:radii.large,backgroundColor:colors.surfaceRaised,borderWidth:1,borderColor:colors.borderSubtle}}>
          <View><PlayerAvatar size={48} uri={player.avatar_url || undefined}/>{online && <View style={{position:'absolute',right:0,bottom:0,width:10,height:10,borderRadius:5,backgroundColor:colors.success,borderWidth:2,borderColor:colors.surfaceRaised}}/>}</View>
          <View style={{flex:1,minWidth:0,gap:5}}><Text numberOfLines={1} style={styles.name}>{label(player)}</Text><Text numberOfLines={1} style={styles.detail}>{message ? message.removed?ui('moderation.removed'):message.text : ui('common.no_messages_yet')}</Text></View>
          <View style={{alignSelf:'stretch',alignItems:'flex-end',justifyContent:'space-between',gap:8}}>
            <ContextMenu label={`${ui('common.player_actions')} · ${label(player)}`}>{close=><MenuAction label={ui('social.message')} onPress={()=>{close();void startConversation(player);}}/>}</ContextMenu>
            {message && <NativeText style={[styles.detail,{fontSize:10,lineHeight:14}]}>{new Date(message.sent_at).toDateString()===new Date().toDateString()?new Date(message.sent_at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):new Date(message.sent_at).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</NativeText>}
          </View>
        </Pressable>;
      })}</View>
    </> : <>    <View style={styles.sectionHeading}><Text style={styles.heading}>{onlineOnly ? ui("social.online_friends") : ui("social.your_friends")}</Text><Text style={styles.count}>{visibleFriends.length}</Text></View>
    {!visibleFriends.length && <Text style={styles.detail}>{onlineOnly ? ui("social.no_online_friends") : ui("social.no_friends_yet")}</Text>}
    <ScrollView testID="friends-list" nestedScrollEnabled style={expandedFriends ? {maxHeight:420} : undefined} scrollEnabled={expandedFriends}>
    {(friendLimit && !expandedFriends ? visibleFriends.slice(0,friendLimit) : visibleFriends).map(player => row(player, <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={ui('social.message')} onPress={() => void startConversation(player)} style={styles.linkButton}><View style={{flexDirection:'row',alignItems:'center',gap:6}}><Ionicons name="chatbubble-outline" size={18} color={colors.accent}/><Text style={styles.link}>{ui("social.message")}</Text></View></Pressable>

    </View>))}

    </ScrollView>
    {!!friendLimit && visibleFriends.length>friendLimit && !expandedFriends && <Pressable accessibilityRole="button" onPress={()=>setExpandedFriends(true)} style={styles.linkButton}><Text style={styles.link}>{ui("common.more")}</Text></Pressable>}</>}

    {active&&rules.view}
    {selected && <RoomSheet visible={active} title={ui("social.chat_with_player", { "player": label(selected) })} closeLabel={ui("common.close_private_chat")} onClose={() => setSelected(null)} scrollable={false}
      footer={<FormFooter>
        {!!(sendError || error) && <Text activity accessibilityRole="alert" style={styles.error}>{sendError || error}</Text>}
        {!available && <Text style={styles.detail}>{ui("social.friend_unavailable")}</Text>}
        <CommunityRulesEntry session={session} />
        <ChatComposer onComposeActivity={chatScroll.showLatest} value={draft} onChange={value => setDrafts(current => ({ ...current, [selected.user_id]: value }))}
          onSend={() => void send()} disabled={busy || !available || outgoing.blockedFor(selected.user_id)} placeholder={ui("social.write_a_private_message")} label={ui("social.message_player", {player: label(selected)})} sendLabel={ui("common.send_privately")} />
      </FormFooter>}>
      <ScrollView ref={chatScroll.scroll} testID="private-chat-history" onScroll={chatScroll.onScroll} scrollEventThrottle={16} onLayout={chatScroll.followLayout} onContentSizeChange={chatScroll.followLayout} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <Text style={[styles.detail,{textAlign:'center',marginBottom:12}]}>{ui('social.times_local')}</Text>
        {historyPending&&<View testID="private-chat-loading" style={{gap:12}}><ActivityLine/>{!visibleMessages.length&&[0,1,2].map(index=><View key={index} style={{alignSelf:index===1?'flex-end':'flex-start',width:index===1?'55%':'70%',height:42,borderRadius:12,backgroundColor:colors.surfaceRaised}}/>)}</View>}
        {!historyPending&&viewedConversation===selected.user_id&&!visibleMessages.length && <Text style={styles.detail}>{ui("common.no_messages_yet")}</Text>}
        {visibleMessages.map((message,index) => <View key={message.id} onLayout={event=>chatScroll.focusLayout(message.id,event.nativeEvent.layout.y)}>
          {(index === 0 || localChatDay(message.sent_at) !== localChatDay(visibleMessages[index-1].sent_at)) &&
            <View testID="private-chat-date-separator" style={{flexDirection:'row',alignItems:'center',gap:10,marginVertical:12}}>
              <View style={{flex:1,height:1,backgroundColor:colors.borderSubtle}}/>
              <Text style={[styles.detail,{fontFamily:fonts.medium,fontSize:12}]}>{chatDayLabel(message.sent_at,chatNow,ui('social.today'),ui('social.yesterday'))}</Text>
              <View style={{flex:1,height:1,backgroundColor:colors.borderSubtle}}/>
            </View>}
          <ChatMessage delivery={message.delivery} sendError={message.send_error} onDismiss={message.delivery==='failed'?()=>outgoing.dismiss(message.retry_id!):undefined} onRetry={message.can_retry?()=>outgoing.retry(message.retry_id!):undefined} tableStyle privateChat own={message.sender_id===session.user_id}
          message={{...message,sender_name:message.sender_id===session.user_id?ui('common.you'):label(selected)}}
          action={<ReportButton menu session={session} enabled={blocking.reporting && !message.removed} scope="direct" messageId={message.id} player={{user_id:message.sender_id,display_name:label(selected)}}/>}/></View>)}
      </ScrollView>
    </RoomSheet>}
    {!!error && <Text activity accessibilityRole="alert" style={styles.error}>{uiLabel(error, 'feedback')}</Text>}
  </View>;
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  panel: { ...gamePanelFinish(colors), backgroundColor: colors.surface, padding: 16, borderRadius: radii.large, gap: 12 },
  title: { fontFamily: fonts.display, fontSize: typography.pageTitle, color: colors.text }, heading: { fontFamily: fonts.medium, fontSize: 16, color: colors.text },
  sectionHeading: { flexDirection:'row',alignItems:'center',gap:10,borderTopWidth:1,borderColor:colors.border,paddingTop:16,marginTop:4 },
  count: { color:colors.textMuted,backgroundColor:colors.surfaceRaised,borderRadius:16,paddingHorizontal:10,paddingVertical:4,fontFamily:fonts.medium },
  detail: { fontFamily: fonts.body, fontSize: 11, lineHeight: 18, color: colors.textMuted },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 }, row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, backgroundColor:colors.surfaceRaised,borderRadius: radii.medium,padding:12 },
  name: { fontFamily: fonts.medium, fontSize: 15, color: colors.text }, actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  searchField: { flex:1,minWidth:0,flexDirection:'row',alignItems:'center',paddingLeft:12,borderWidth:1,borderColor:colors.border,borderRadius: radii.medium,backgroundColor:colors.background },
  input: { flex: 1, minWidth:0, padding: 12, color: colors.text, backgroundColor: 'transparent', fontFamily: fonts.body },
  button: { ...gameControlFinish(colors), minHeight: 44, paddingHorizontal: 16, borderRadius: radii.medium, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.coin, borderWidth: 1, borderColor: colors.coinBorder },
  smallButton: { minHeight: 40, paddingHorizontal: 10, borderRadius: radii.medium, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.accent },
  linkButton: { minHeight: 40, paddingHorizontal: 8, justifyContent: 'center' }, buttonText: { fontFamily: fonts.medium, fontSize: 12, color: colors.onCoin }, link: { fontFamily: fonts.medium, fontSize: 11, color: colors.accent }, disabled: { opacity: visualStates.disabledOpacity },
  message: { alignSelf: 'flex-start', maxWidth: '85%', backgroundColor: colors.background, padding: 10, borderRadius: radii.medium, marginVertical: 4 }, mine: { alignSelf: 'flex-end', backgroundColor: colors.surfaceSelected },
  messageText: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: colors.text }, error: { fontFamily: fonts.body, fontSize: 12, color: colors.danger },
});
