import {acknowledgeNotificationIds} from '../multiplayer/useNotificationAction';
import {HatterikaResume, HatterikaRoom} from './HatterikaRoom';
import {PublicPlay} from '../components/PublicPlay';
import {Practice} from '../practice/Practice';
import {PlayModePicker} from '../components/PlayModePicker';
import {RetainedLobbyTab} from '../components/RetainedLobbyTab';
import {diagnostic} from '../diagnostics/events';
import {SignupValidation} from '../components/SignupValidation';
import {validSignupUsername,validSignupPassword} from '../auth/signupValidation';
import {recipientMatches} from '../notifications/notificationDestination';
import type { LedgerTarget } from '../components/RoomLedger';
import {HeaderHomeContext} from '../components/BrandArt';
import {NotificationActionView} from '../components/NotificationActionView';
import {PlayerAvatar} from '../components/PlayerAvatar';
import {AvatarPicker} from '../components/AvatarPicker';
import { SignupVerification } from './RecoveryScreen';
import {SignupRules} from '../components/moderation/SignupRules';
import {AppText as Text} from '../components/AppText';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import {PushProvider} from '../notifications/PushProvider';
import { PolicyLinks } from '../components/moderation/PublicPolicies';
import { isCurrentSession } from '../multiplayer/session';
import { accountStyles } from '../components/AccountPage';
import { ForgotPassword } from './RecoveryScreen';
import { isActiveTable } from '../multiplayer/tableNavigation';
import { usePersistentNotice } from '../multiplayer/usePersistentNotice';
import { playerError } from '../multiplayer/playerError.ts';
import { ui, uiLabel } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { legacyRoomActions } from '../multiplayer/legacyRoomActions';
import type { RoomActions } from '../multiplayer/RoomActions';
import { RoomInvitations } from '../components/RoomInvitations';
import { visualStates, radii, gameTabFinish, gameSeparatorFinish, gameControlFinish, gameHeadingFinish, gamePanelFinish, fonts, typography, useTheme, useThemedStyles, type ThemeColors } from '../theme';
import {CreationCards,useCreationProgress} from '../components/CreationCards';
import {CreateTableSheet} from '../components/CreateTableSheet';
import { ActiveGames, type ActiveTable } from '../components/ActiveGames';
import type { TableEntry } from '../multiplayer/tableNavigation';
import { RoomMemberDetails } from '../components/RoomMemberDetails';
import { FormInput, FormScrollView } from '../components/FormInput';
import { KeyboardFrame } from '../components/KeyboardFrame';
import { FormFooter } from '../components/FormFooter';
import { Ionicons } from '@expo/vector-icons';
import { RoomToolbar } from '../components/RoomToolbar';
import { RoomSheet } from '../components/RoomSheet';
import { useDismissalAction } from '../components/useDismissalAction';
import { ProfileModal } from '../components/ProfileModal';
import { LobbyLedger } from '../components/LobbyLedger';
import { LobbyNavigation } from '../components/LobbyNavigation';
import { RoomCard } from '../components/RoomCard';
import { useRoomChat } from '../components/RoomChat';
import { InvitationPreview } from '../components/InvitationPreview';
import { CopyRoomCode, RoomShareActions, ShareLink } from '../components/ShareLink';
import { readJoinTarget, roomInvitationCode, type Invitation } from '../multiplayer/invitations';
import { AppHeader, HeaderProfileContext } from '../components/AppHeader';
import { HeaderAction } from '../components/HeaderAction';
import { NotificationBell } from '../components/NotificationBell';
import {PracticeAlerts} from '../practice/alerts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {Pressable, StyleSheet, TextInput, useWindowDimensions, View} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProfileScreen } from './ProfileScreen';
import { usePlayerPhrases } from '../multiplayer/usePlayerPhrases';
import { RoomGameControl } from '../components/RoomGameControl';
import { GameRoomNameContext } from '../components/GameTableHeader';
import { TableTransfer } from '../components/TableTransfer';
import { useCommunityRulesGate } from '../components/moderation/CommunityRules';
import { FriendsPanel } from '../components/FriendsPanel';
import { RoomLedger } from '../components/RoomLedger';

import { apiUrl, request } from '../multiplayer/api';
import type { Room } from '../multiplayer/session';
import { useRoomSession } from '../multiplayer/useRoomSession';
import { AuthBackButton, AuthMethodChoices } from '../components/AuthMethodChoices';
import { validOptionalEmail } from '../auth/email';

type InvitePlayer = { avatar_url?: string | null; user_id: string; display_name: string; username?: string | null };

export function SharedRoomsScreen({ onExit, invitation: externalInvitation, dismissInvitation, roomActions = legacyRoomActions }: { roomActions?: RoomActions; onExit: () => void; invitation?: Invitation | null; dismissInvitation?: () => void }) {
  useUiLanguage();
  const [codeInvitation, setCodeInvitation] = useState<Invitation | null>(null);
  useEffect(()=>{if(externalInvitation)setCodeInvitation(null);},[externalInvitation]);
  const invitation = codeInvitation || externalInvitation;
  const clearInvitation = () => { setCodeInvitation(null); dismissInvitation?.(); };
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const {width,fontScale} = useWindowDimensions();
  const wide = width >= 900;
  const [roomToolsOpen, setRoomToolsOpen] = useState(false);
  const [lobbyTab, setLobbyTab] = useState<'home' | 'find' | 'rooms' | 'players' | 'createJoin' | 'games' | 'chat' | 'ledger'>('home');
  const [chatPlayer,setChatPlayer]=useState<string>();
  const [chatRequestId,setChatRequestId]=useState<string>();
  const [friendNotification,setFriendNotification]=useState<string>();
  const [notificationNavigationId,setNotificationNavigationId]=useState<string>();
  const [notificationChat,setNotificationChat]=useState<{matchId:string;eventId:string;scope?:'table'|'game';gameId?:string}|undefined>();
  useEffect(() => { diagnostic('app.transition', {screen: 'lobby', tab: lobbyTab}); }, [lobbyTab]);
  const [roomTab,setRoomTab]=useState<'own'|'friends'>('own');
  const [hatterikaRoom,setHatterikaRoom]=useState<Room>();
  const [createTableOpen,setCreateTableOpen]=useState(false);
  const [greetingIdentity, setGreetingIdentity] = useState<InvitePlayer | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [memberProfiles, setMemberProfiles] = useState<Record<string, InvitePlayer>>({});
  const [memberError, setMemberError] = useState('');
  const [memberRetry, setMemberRetry] = useState(0);
  const [selectedMember, setSelectedMember] = useState<InvitePlayer | null>(null);
  const [ledgerTarget,setLedgerTarget]=useState<LedgerTarget>();
  const requestedPanel = useRef<{roomId:string; panel:'ledger'|'chat'} | undefined>(undefined);
  const [roomPanel, setRoomPanel] = useState<'chat' | 'members' | 'more' | 'ledger' | null>(null);
  const [form, setForm] = useState<'create' | 'join'>("create");
  const [linkedMatch, setLinkedMatch] = useState<string>();
  const [linkedEntry, setLinkedEntry] = useState<{ matchId: string; action: TableEntry;
    joinView?:import('../multiplayer/playFeed').JoinView; initialView?:import('./LiveGameTable').RoomSnapshot }>();
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [rulesAccepted,setRulesAccepted] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [signupAvatar,setSignupAvatar]=useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [lobbyProfileOpen, setLobbyProfileOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const passwordMismatch = authMode === 'signup' && password !== confirmPassword;
  const usernameInput = useRef<TextInput>(null), passwordInput = useRef<TextInput>(null), confirmPasswordInput = useRef<TextInput>(null);
  const shared = useRoomSession(roomActions);
  const creation=useCreationProgress(shared.runtime);
  const roomCreating=creation.cards.some(card=>card.kind==='room');
  const authDisabled = shared.loggingIn || (authMode === 'signup'
    ? !validSignupUsername(username) || !validSignupPassword(password) || !confirmPassword || passwordMismatch || !validOptionalEmail(email) || !rulesAccepted
    : username.trim().length < 3 || password.length < 8);
  function submitAccount() {
    if (!authDisabled) {
      const signup=authMode === 'signup';
      void shared.loginAccount(username, password, signup, email, rulesAccepted).then(success=>{if(success&&signup)setSignupAvatar(true);});
    }
  }
  const { session, rooms, room, game, setGame, expired } = shared;
  useEffect(()=>{if(!session||expired)setSignupAvatar(false);},[session?.token,expired]);
  const acknowledgedPush=useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(!session || expired || !invitation?.sourceNotificationId || invitation.recipientId!==session.user_id
        || (process.env.EXPO_PUBLIC_RUNTIME_MODE==='distributed-original' && !shared.runtime))return;
    const id=invitation.sourceNotificationId;
    if(acknowledgedPush.current===id)return;
    acknowledgedPush.current=id;
    void acknowledgeNotificationIds(session,[id]).catch(()=>{
      if(acknowledgedPush.current===id)acknowledgedPush.current=undefined;
    });
  },[session?.token,expired,shared.runtime,invitation]);
  const previousAccount=useRef(session?.user_id);
  useEffect(()=>{
    if(previousAccount.current!==session?.user_id){setChatPlayer(undefined);setChatRequestId(undefined);setFriendNotification(undefined);setNotificationChat(undefined);setNotificationNavigationId(undefined);setLobbyTab('home');previousAccount.current=session?.user_id;}
  },[session?.user_id]);
  const [roomTablesLoading, setRoomTablesLoading] = useState(true);
  useEffect(() => { if (!room) setRoomTablesLoading(true); }, [room?.room_id]);
  useEffect(()=>{
    if(invitation?.notificationKind==='public_play' && session && !expired && recipientMatches(invitation,session.user_id)){
      shared.exitRoom();
      setLobbyTab('find');
      clearInvitation();
      return;
    }
    if(invitation?.otherUserId&&session&&!expired&&recipientMatches(invitation,session.user_id)&&(process.env.EXPO_PUBLIC_RUNTIME_MODE !== 'distributed-original'||!!shared.runtime)){
      setChatPlayer(invitation.otherUserId);setChatRequestId(invitation.eventId);setFriendNotification(invitation.notificationKind?.startsWith('friend_')?invitation.otherUserId:undefined);setLobbyTab(invitation.notificationKind?.startsWith('friend_')?'players':'chat');shared.exitRoom();if(invitation.notificationKind?.startsWith('friend_'))clearInvitation();
    }
  },[invitation,session?.token,expired,shared.runtime]);

  const reconnecting = usePersistentNotice(!!room && !expired && shared.status !== 'connected');
  useEffect(() => {
    if (!session || expired) { setGreetingIdentity(null); return; }
    if (room) return;
    const controller = new AbortController();
    void request<InvitePlayer>('/auth/me', session, undefined, controller.signal)
      .then(identity => { if (!controller.signal.aborted) setGreetingIdentity(identity); })
      .catch(() => { /* Keep the lobby usable if the optional greeting cannot load. */ });
    return () => controller.abort();
  }, [session?.user_id, session?.token, expired, room?.room_id]);
  const practiceAlerts=useMemo(()=>new PracticeAlerts(),[session?.token,session?.user_id]);
  const [practice,setPractice]=useState(false);
  useEffect(()=>{setPractice(false);},[session?.user_id,expired,invitation?.eventId]);
  const greetingName = greetingIdentity?.user_id === session?.user_id
    ? greetingIdentity?.display_name?.trim() || greetingIdentity?.username?.trim() : '';

  const [viewedMatch,setViewedMatch]=useState<string|null>(null);
  const [gameOpen, setGameOpen] = useState(false);
  const [transferring,setTransferring]=useState(false);
  const lobbyRules=useCommunityRulesGate(session||{user_id:'',token:''});
  useEffect(()=>{if(room&&linkedMatch)setTransferring(true);else if(!linkedMatch)setTransferring(false);},[room?.room_id,linkedMatch]);
  useEffect(()=>{if(gameOpen || !session || expired)setTransferring(false);},[gameOpen,session?.token,expired]);
  const current = rooms.find(item => item.room_id === room?.room_id) || room;
  const chat = useRoomChat({ roomId: room?.room_id || '', session: session || { token: '', user_id: '' }, connected: !!room && !!session && !expired && !gameOpen && shared.status === 'connected',
    onlineIds: shared.presenceFresh && (current?.presence_status ? current.presence_status === 'observed' : !shared.runtime) ? current?.connected_members : undefined,
    launcherVisible: false, expanded: roomPanel === 'chat', onExpandedChange: open => setRoomPanel(current => open ? 'chat' : current === 'chat' ? null : current), bottomOffset: 56,
    renderLauncher: ({ unread, blocked, toggle }) => <RoomToolbar inline={roomPanel === null} onLedger={() => setRoomPanel("ledger")} panel={roomPanel} unread={unread} chatBlocked={blocked} onTables={() => setRoomPanel(null)} onChat={toggle} onMembers={() => setRoomPanel("members")} onMore={() => setRoomPanel("more")} />,
  });
  useEffect(() => {
    setLedgerTarget(undefined); setInviteOpen(false); setRoomPanel(room && requestedPanel.current?.roomId === room.room_id ? requestedPanel.current.panel : null); setSelectedMember(null); requestedPanel.current = undefined;
  }, [room?.room_id]);
  useEffect(() => { if (gameOpen) setRoomPanel(null); }, [gameOpen]);
  const personal = usePlayerPhrases(session, !!session && !expired);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [roomInviteQuery, setRoomInviteQuery] = useState('');
  const [roomInviteResults, setRoomInviteResults] = useState<InvitePlayer[]>([]);
  const [roomInvitees, setRoomInvitees] = useState<InvitePlayer[]>([]);
  const [roomInviteError, setRoomInviteError] = useState('');
  const [roomInviteSearching, setRoomInviteSearching] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const roomSheetVisible = !deletingRoom && !gameOpen && roomPanel !== null && roomPanel !== 'chat';
  const roomSheetDismissal = useDismissalAction(roomSheetVisible, () => setRoomPanel(null));
  const roomScope = useRef({ roomId: room?.room_id, token: session?.token, expired });
  roomScope.current = { roomId: room?.room_id, token: session?.token, expired };
  const pendingRoomDeletion = useRef<{ roomId: string; token: string } | null>(null);
  useEffect(() => { setDeleteConfirming(false); }, [room?.room_id, session?.token]);

  useEffect(() => {
    setPassword(''); setConfirmPassword(''); setEmail('');
    setLobbyProfileOpen(false); setMemberProfiles({}); setMemberError('');
    setRoomInviteQuery(''); setRoomInviteResults([]); setRoomInvitees([]); setRoomInviteError('');
    setName(''); setCode(''); setSelectedMember(null); setLinkedMatch(undefined); setLinkedEntry(undefined);
    setHatterikaRoom(undefined); setGameOpen(false); setError(''); setAuthMode('signin');
    setCreateTableOpen(false); setRoomTab('own');
  }, [session?.token]);

  const mounted = useRef(true);
  const roomOperationPending = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const target = pendingRoomDeletion.current;
    if (target && (expired || target.roomId !== room?.room_id || target.token !== session?.token)) {
      roomSheetDismissal.cancel(); pendingRoomDeletion.current = null;
      roomOperationPending.current = false; setBusy(false); setDeletingRoom(false);
    }
  }, [room?.room_id, session?.token, expired, roomSheetDismissal.cancel]);
  function deleteCurrentRoom() {
    if (!room || !session || expired || busy || roomOperationPending.current) return;
    const targetRoom = room.room_id, targetSession = session;
    pendingRoomDeletion.current = { roomId: targetRoom, token: targetSession.token };
    roomOperationPending.current = true;
    setBusy(true); setDeletingRoom(true); setDeleteConfirming(false);
    roomSheetDismissal.afterDismiss(() => {
      pendingRoomDeletion.current = null;
      void (async () => {
        try {
          // A session/room change during the native animation cancels this action.
          if (!roomScope.current.expired && roomScope.current.roomId === targetRoom && roomScope.current.token === targetSession.token
            && isCurrentSession(apiUrl, targetSession)) await shared.deleteRoom();
        } finally {
          roomOperationPending.current = false;
          if (mounted.current) { setBusy(false); setDeletingRoom(false); setRoomPanel(null); }
        }
      })();
    });
  }
  async function leaveMembership() {
    if (!await shared.leaveRoom()) return; setRoomToolsOpen(false); setError('');
  }
  function joinRoom(target: Room, targetGame?: 'callbreak' | 'marriage' | 'flush' | 'hatterika') {
    if (roomOperationPending.current || busy) return;
    roomOperationPending.current = true;
    setBusy(true); setLinkedMatch(undefined); setError('');
    void shared.joinRoom(target, targetGame).then(ok => { if (ok) { setPublicRoomsOpen(false); setRoomToolsOpen(false); } }).finally(() => { roomOperationPending.current = false; if (mounted.current) setBusy(false); });
  }
  function joinByCode() {
    if (!session || busy || expired || roomOperationPending.current) return;
    const target = readJoinTarget(code);
    if (!target) { setError(ui("feedback.enter_a_valid_room_code_table_code_or_invitation_link")); return; }
    setError('');
    if (target.matchId) { setCodeInvitation(target); setRoomToolsOpen(false); return; }
    joinRoom(rooms.find(item => item.room_id === target.roomId) || { room_id: target.roomId, name: 'Joined room', members: [] });
  }
  function enterRoom(target: Room, targetGame?: 'callbreak' | 'marriage' | 'flush' | 'hatterika') {
    setPublicRoomsOpen(false); setRoomToolsOpen(false); shared.enterRoom(target, targetGame); setError('');
  }
  const entryVersion=useRef(0);
  function returnFromTransfer(){
    entryVersion.current++;
    roomOperationPending.current=false;
    setBusy(false);setTransferring(false);
    setLinkedEntry(undefined);setLinkedMatch(undefined);
    setNotificationChat(undefined);setNotificationNavigationId(undefined);
    shared.exitRoom();
  }
  async function enterActiveTable(table: ActiveTable, action: TableEntry) {
    if (!session || busy || roomOperationPending.current) return;
    const target = rooms.find(item => item.room_id === table.room_id)??{room_id:table.room_id,name:table.room_name,members:[]};
    const version=++entryVersion.current;
    roomOperationPending.current = true; setBusy(true); setTransferring(true); setError('');
    try {
      const joinView=shared.runtime && table.table_id && table.table_revision!==undefined
        ? {room_id:table.room_id,table_id:table.table_id,match_id:table.match_id,table_revision:table.table_revision,invitation_id:table.invitation_id}
        : undefined;
      const accepting=!!table.invitation_id&&!table.current_user?.is_seated;
      if(accepting && table.invitation_id)await request(`/test-games/invitations/${encodeURIComponent(table.invitation_id)}/accept`,session,joinView?{joinView}:{});
      if(version!==entryVersion.current || !isCurrentSession(apiUrl,session))return;
      setLinkedEntry({ matchId: table.match_id, action, joinView }); setLinkedMatch(table.match_id);
      // Distributed invitation acceptance commits room membership. Existing
      // members can also open the room directly. Table reads still check access.
      const member=accepting || table.current_user?.is_seated || shared.memberships.some(row=>row.room_id===table.room_id);
      const entered=shared.runtime && !shared.runtime.roomCommandId && member
        ? shared.enterRoom(target,table.game_type)
        : await shared.joinRoom(target,table.game_type);
      if(version!==entryVersion.current)return;
      if(!entered){setTransferring(false);setLinkedEntry(current=>current?.matchId===table.match_id?undefined:current);setLinkedMatch(current=>current===table.match_id?undefined:current);}
    }catch(failure){
      if(version===entryVersion.current){setTransferring(false);setError(playerError(failure));}
    }finally {
      if(version===entryVersion.current){roomOperationPending.current=false;setBusy(false);}
    }
  }
  function signOut() { void shared.signOut(); onExit(); }
  const roomFormVisible=useRef(roomToolsOpen);roomFormVisible.current=roomToolsOpen;
  async function createRoom() {
    if (!session || roomOperationPending.current || busy || expired) return;
    if (!name.trim()) { setError(ui("feedback.enter_a_room_name")); return; }
    roomOperationPending.current = true; setBusy(true); setError('');
    try {
      const created = await shared.roomActions.create(session, { name: name.trim(), visibility: 'public', invitees: roomInvitees.map(player => player.user_id) });
      if (!mounted.current || !isCurrentSession(apiUrl, session)) return;
      setName(''); setRoomInviteQuery(''); setRoomInviteResults([]); setRoomInvitees([]);shared.createdRoom(created);if(roomFormVisible.current)enterRoom(created);
    } catch (error) { if (mounted.current) setError(playerError(error, ui("feedback.could_not_create_room"))); }
    finally { roomOperationPending.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    if (!session || !roomToolsOpen || form !== 'create' || roomInviteQuery.trim().length < 2) { setRoomInviteResults([]); return; }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const players = await request<InvitePlayer[]>(`/players/search?q=${encodeURIComponent(roomInviteQuery.trim())}`, session, undefined, controller.signal);
        if (!controller.signal.aborted) { setRoomInviteResults(players); setRoomInviteError(''); }
      } catch (failure) { if (!controller.signal.aborted) setRoomInviteError(playerError(failure, ui("feedback.could_not_search_recent_players"))); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form, roomInviteQuery, roomToolsOpen, session?.token]);
  async function searchRoomDirectory() {
    if (!session || roomInviteQuery.trim().length < 2 || roomInviteSearching) return;
    setRoomInviteSearching(true); setRoomInviteError('');
    try {
      const players = await request<InvitePlayer[]>(`/players/directory?q=${encodeURIComponent(roomInviteQuery.trim())}`, session);
      if (!isCurrentSession(apiUrl, session)) return;
      setRoomInviteResults(players);
      if (!players.length) setRoomInviteError(ui("feedback.no_player_found_with_that_exact_name_username_or_user_id"));
    } catch (failure) { setRoomInviteError(playerError(failure, ui("feedback.could_not_search_the_player_directory"))); }
    finally { setRoomInviteSearching(false); }
  }
  const enterRooms = rooms.filter(item => item.creator_id === session?.user_id || item.members.includes(session?.user_id || ''));
  const ownedRooms = rooms.filter(item => item.creator_id === session?.user_id);
  const joinedRooms = enterRooms.filter(item => item.creator_id !== session?.user_id);
  const friendRooms = rooms.filter(item => item.creator_is_friend);
  const publicRooms = rooms;
  const [publicRoomsOpen, setPublicRoomsOpen] = useState(false);

  const roomCard = (item: Room) => <View key={item.room_id} style={wide ? { width: '48.8%' } : { width: '100%' }}>
    <RoomCard room={item} member={enterRooms.includes(item)} busy={busy}
      owner={item.creator_id === session?.user_id}
      onRemove={async () => {
        if (!session || !isCurrentSession(apiUrl, session)) return;
        if (item.creator_id === session.user_id) {
          await shared.roomActions.remove(session, item.room_id);
        } else {
          await shared.roomActions.leave(session, item.room_id);
        }
      }}
      activeTables={shared.memberships.find(m => m.room_id === item.room_id)?.tables.filter(isActiveTable).length}
      onPress={() => { setLinkedMatch(undefined); if (enterRooms.includes(item)) enterRoom(item); else joinRoom(item); }} />
  </View>;
  const previewMembers = (current?.member_previews || []).filter(member => member.display_name?.trim()).slice(0, 4);
  const roomMembers = [...new Set([...(current?.members || []), ...(room && session && shared.status === 'connected' ? [session.user_id] : [])])];
  const selectedGame = game === 'flush' || game === 'marriage' || game === 'hatterika' ? game : 'callbreak';
  const memberKey = [...roomMembers].sort().join(',');
  useEffect(() => {
    if (!session || !room || roomPanel !== 'members') return;
    const controller = new AbortController();
    setMemberProfiles({}); setMemberError('');
    void request<InvitePlayer[]>(`/rooms/${encodeURIComponent(room.room_id)}/members`, session, undefined, controller.signal)
      .then(players => {
        if (!controller.signal.aborted) setMemberProfiles(Object.fromEntries(players.map(player => [player.user_id, player])));
      }).catch(() => {
        if (!controller.signal.aborted) setMemberError(ui("feedback.could_not_load_member_names"));
      });
    return () => controller.abort();
  }, [session?.token, room?.room_id, roomPanel, memberKey, memberRetry]);

  if(signupAvatar&&session&&!expired)return <AvatarPicker session={session} onboarding onSaved={()=>{}} onDone={()=>setSignupAvatar(false)}/>;

  const modePicker = !!session && !expired && !room && !invitation && lobbyTab === 'home';
  const publicPlay = !!session && !expired && !room && !invitation && lobbyTab === 'find';
  const resumeCards = session && !expired && !room && (lobbyTab === 'home' || lobbyTab === 'rooms') &&
    shared.memberships.map(m => {
      const active = m.active_game;
      if (!active?.player_is_participant || !isActiveTable(active)) return null;
      const target = rooms.find(r => r.room_id === m.room_id);
      if (!target) return null;
      return <Pressable key={m.room_id} accessibilityRole="button"
        accessibilityLabel={ui('rooms.return_to_table_tablename', {tableName: target.name})}
        onPress={() => { setLinkedMatch(active.game_id); enterRoom(target, active.game_type); }} style={styles.resumeCard}>
        <View style={{flex: 1, gap: 4}}>
          <Text style={styles.eyebrow}>{ui('rooms.continue_playing')}</Text>
          <Text style={styles.resumeTitle}>{({callbreak: 'Call Break', marriage: 'Marriage', flush: 'Flush', hatterika:ui('hatterika.title')})[active.game_type]}</Text>
          <Text style={styles.description}>{target.name}</Text>
        </View>
        <Ionicons name="arrow-forward-circle" size={28} color={colors.accent} />
      </Pressable>;
    });
  return <HeaderHomeContext.Provider value={()=>{setLinkedMatch(undefined);dismissInvitation?.();if(session&&!expired){shared.exitRoom();setLobbyTab('home');}else onExit();}}><PushProvider session={expired ? null : session} viewedMatch={viewedMatch}>{session&&!expired&&current&&room&&!viewedMatch&&<NotificationActionView session={session} action={{kind:'room',roomId:room.room_id}}/>}<HeaderProfileContext.Provider value={session && !expired ? close => <ProfileScreen session={session} personal={personal} onBack={close} onSignOut={signOut} /> : null}><KeyboardFrame><ThemeBackdrop /><FormScrollView accessibilityElementsHidden={transferring} importantForAccessibility={transferring?"no-hide-descendants":"auto"} aria-hidden={transferring} pointerEvents={transferring?"none":"auto"} keyboardShouldPersistTaps="handled" style={styles.page} contentContainerStyle={[styles.container, (room || modePicker) && { flexGrow: 1 }, {
    paddingTop: Math.max(insets.top, 16), paddingBottom: (room ? Math.max(insets.bottom, 28) + 64 : Math.max(24,insets.bottom)),
    paddingLeft:Math.max(16,insets.left),paddingRight:Math.max(16,insets.right),
  }]}>
    <View style={[styles.content, modePicker && {flexGrow: 1}, !session && {maxWidth: 460}, room && { flexGrow: 1, maxWidth: 760 }]}>
      {session && !expired && <SignupVerification key={session.token} session={session} />}
      <AppHeader loading={shared.loggingIn || (!publicPlay && !expired && (
        (!!session && !gameOpen && creation.cards.length > 0) ||
        ((!room || !roomTablesLoading) && !!(reconnecting || shared.connectionNotice || shared.recoveryKind))
      ))} logoSize={!session ? (wide ? 60 : 52) : undefined} lobby={!room && !!session} onOpenProfile={!room ? () => setLobbyProfileOpen(true) : undefined} inlineActions={session && !expired && !publicPlay ? <NotificationBell practiceAlerts={practiceAlerts} session={session} onOpenActivity={target=>{
        setCodeInvitation(target);
      }} onOpenTable={invited => {
        setLinkedMatch(invited.match_id);
        enterRoom({ room_id: invited.room_id, name: invited.room_name, members: [] }, invited.game_type);
      }} onOpenRoom={invited => enterRoom({ room_id: invited.room_id, name: invited.room_name, members: [] })} /> : null} />
      {!publicPlay && session && (!room || !roomTablesLoading) && !roomToolsOpen && !!(error || shared.error) && <Text activity accessibilityRole="alert" style={styles.error}>{uiLabel(error || shared.error, 'feedback')}</Text>}
      {invitation?.otherUserId && session && !expired && recipientMatches(invitation,session.user_id) && <View style={{padding:12,gap:8}}>
        {process.env.EXPO_PUBLIC_RUNTIME_MODE==='distributed-original'&&!shared.runtime&&!shared.startupError&&<Text style={{color:colors.text}}>{ui('feedback.notification_opening')}</Text>}
        {!!shared.startupError&&<><Text accessibilityRole="alert" style={{color:colors.danger}}>{shared.startupError}</Text><Pressable accessibilityRole="button" onPress={shared.retry}><Text style={{color:colors.accent}}>{ui('rooms.retry_invitation')}</Text></Pressable></>}
        <Pressable accessibilityRole="button" onPress={clearInvitation}><Text style={{color:colors.accent}}>{ui('rooms.dismiss_invitation')}</Text></Pressable>
      </View>}
      {invitation && session && !recipientMatches(invitation,session.user_id) ? <View style={{padding:20,gap:12}}><Text accessibilityRole="alert" style={{color:colors.text}}>{ui('feedback.notification_account')}</Text><Pressable accessibilityRole="button" onPress={clearInvitation}><Text style={{color:colors.accent}}>{ui('rooms.dismiss_invitation')}</Text></Pressable></View> : invitation && invitation.notificationKind !== 'public_play' && !invitation.otherUserId && session && !expired ? <InvitationPreview key={`${invitation.roomId}:${invitation.matchId}`} invitation={invitation} session={session} ready={process.env.EXPO_PUBLIC_RUNTIME_MODE !== 'distributed-original' || !!shared.runtime}
        startupError={shared.startupError} retrySession={shared.retry}
        dismiss={clearInvitation} join={async (target, gameType, matchId) => {
          const panel = invitation.notificationKind?.startsWith('settlement_') ? 'ledger' : invitation.scope==='room' ? 'chat' : null;
          const joined = invitation.notificationKind && !invitation.notificationKind.endsWith('invitation')
            ? shared.enterRoom(target,gameType) : await shared.joinRoom(target, gameType);
          if (joined) {
            setLinkedEntry(undefined); setLinkedMatch(matchId);setNotificationNavigationId(invitation.eventId);
            setNotificationChat(invitation.notificationKind==='chat'&&matchId?{matchId,eventId:invitation.eventId??`${Date.now()}`,scope:invitation.scope==='game'?'game':'table',gameId:invitation.gameId} : undefined);
            if(panel==='ledger')setLedgerTarget(undefined);
            if(panel && room?.room_id!==target.room_id)requestedPanel.current={roomId:target.room_id,panel};
            setRoomPanel(panel);clearInvitation();
          }
          return joined;
        }} /> : room ? <>
        <View testID="room-hero" style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSubtle, borderRadius: 16, padding: 12, gap: 6, marginTop: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}><Text accessibilityRole="header" style={{ fontFamily: fonts.editorial, fontSize: 22, color: colors.text }}>{current?.name || room.name}</Text>
              <Text style={{ fontFamily: fonts.body, color: colors.textMuted, fontSize: 13 }}>{ui("rooms.members_members_online_online", { "members": roomMembers.length, "online": current?.presence_status && current.presence_status !== 'observed' ? '—' : current?.connected_members?.length || 0 })}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("common.back_to_lobby")} onPress={() => { setLinkedMatch(undefined); shared.exitRoom(); }} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="arrow-back" size={24} color={colors.accent} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.more_room_actions")} onPress={() => setRoomPanel("more")} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="settings-outline" size={25} color={colors.accent} /></Pressable>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.preview_room_members")} onPress={() => setRoomPanel("members")} style={{ flex: 1, flexDirection: 'row', gap: 5, minHeight: 44, alignItems: 'center' }}>
              {previewMembers.map(member => <View key={member.user_id} accessibilityLabel={member.display_name} style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: colors.tableTrim, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.text, fontFamily: fonts.medium }}>{member.display_name.trim().slice(0, 1).toUpperCase()}</Text></View>)}
              {roomMembers.length > previewMembers.length && <Text style={{ color: colors.textMuted, fontFamily: fonts.medium }}>+{roomMembers.length - previewMembers.length}</Text>}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.invite_to_room")} onPress={() => { setInviteOpen(true); setRoomPanel("members"); }} style={{ borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primary, paddingHorizontal: 20, minHeight: 44, borderRadius: radii.medium, justifyContent: 'center' }}><Text style={{ color: colors.onPrimary, fontFamily: fonts.medium }}>{ui("rooms.invite")}</Text></Pressable>
          </View>
        </View>
        {session && !expired && !gameOpen && !hatterikaRoom && <HatterikaResume
          resume={()=>setHatterikaRoom(room)} key={room.room_id+session.user_id} session={session} room={room} />}
        {!roomTablesLoading && !gameOpen && roomPanel === null && chat.navigation}
        <View style={[styles.columns, { flex: 1 }]}>
          <View style={styles.mainColumn}>
            <GameRoomNameContext.Provider value={current?.name||room.name}>{session && <RoomGameControl initialView={linkedEntry?.initialView} joinView={linkedEntry?.joinView} onOpenHatterika={()=>setHatterikaRoom(room)} requestedNavigationId={notificationNavigationId} requestedChat={notificationChat} onOpenLedger={target=>{setLedgerTarget(target);setLinkedMatch(undefined);setLinkedEntry(undefined);setRoomPanel("ledger");}} onLoadingChange={setRoomTablesLoading} onReturnToTable={table=>void enterActiveTable(table,'watch')} runtime={shared.runtime} socialChannel={shared.socialChannel} onOpenChange={setGameOpen} onViewChange={setViewedMatch} requestedMatchId={linkedMatch} requestedEntry={linkedEntry && linkedEntry.matchId === linkedMatch ? linkedEntry.action : undefined} personal={personal} key={room.room_id} roomId={room.room_id} apiUrl={apiUrl} token={session.token} userId={session.user_id} pokes={shared.pokes} connected={shared.status === 'connected' && !expired} members={current?.connected_members || []} roomMembers={roomMembers} connectionMessage={expired ? shared.error : undefined}
              presenceKnown={shared.presenceFresh && (current?.presence_status ? current.presence_status === 'observed' : !shared.runtime && !!current?.connected_members)} sessionActive={!expired} gameType={selectedGame} onGameTypeChange={setGame} onEntryError={()=>setTransferring(false)} />}</GameRoomNameContext.Provider>
          </View>
        </View>
        {session && <RoomMemberDetails member={selectedMember} session={session} online={!!selectedMember && !!current?.connected_members?.includes(selectedMember.user_id)} onClose={() => { setSelectedMember(null); setRoomPanel("members"); }} />}
        {session && <RoomSheet visible={roomSheetVisible} title={roomPanel === 'members' ? ui("rooms.members_count", { "count": roomMembers.length }) : roomPanel === 'ledger' ? ui("ledger.ledger_settlements") : ui("rooms.room_options")} onClose={() => setRoomPanel(null)} onDismiss={roomSheetDismissal.onDismiss}
          footer={<>{roomPanel === 'members' && <View style={{ paddingHorizontal: 20, paddingVertical: 8, borderTopWidth: 1, borderColor: colors.borderSubtle }}>
              <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.invite_people")} aria-expanded={inviteOpen} accessibilityState={{ expanded: inviteOpen }} onPress={() => setInviteOpen(value => !value)} style={styles.sectionToggle}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Ionicons name="person-add-outline" size={21} color={colors.accent} /><Text style={styles.sectionTitle}>{ui("rooms.invite_people")}</Text></View><Text style={styles.sectionTitle}>{inviteOpen ? '-' : '+'}</Text>
              </Pressable>
            {inviteOpen && <View style={styles.panel}>{current?.creator_id === session.user_id && <RoomInvitations key={room.room_id} room={current!} session={session} />}
              <View>
                <Text style={styles.description}>{ui("rooms.sharing_help")}</Text>
                <View style={styles.codeBox}><Text style={styles.codeLabel}>{ui("rooms.room_code")}</Text><Text selectable accessibilityLabel={ui("common.room_code_accessible", {code: roomInvitationCode(room.room_id)})} style={styles.code}>{roomInvitationCode(room.room_id)}</Text></View>
                <View style={styles.gameTabs}><ShareLink roomId={room.room_id} /><CopyRoomCode roomId={room.room_id} /></View>
              </View>
            </View>}
          </View>}
          <View style={{ height: 64 + Math.max(8, insets.bottom) }}>{chat.navigation}</View>
        </>}>
          {roomPanel === 'members' && <>
            {!!memberError && <View style={{ gap: 8 }}><Text accessibilityRole="alert" style={styles.error}>{uiLabel(memberError, 'feedback')}</Text>
              <Pressable accessibilityRole="button" onPress={() => setMemberRetry(value => value + 1)} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={styles.description}>{ui("rooms.retry_member_names")}</Text></Pressable></View>}
            {[true, false].map(online => {
              const members = roomMembers.filter(member => !!current?.connected_members?.includes(member) === online);
              if (!members.length) return null;
              return <View key={String(online)} style={{ gap: 6 }}>
                <Text style={styles.eyebrowDark}>{online ? ui("rooms.online") : ui("rooms.offline")} · {members.length}</Text>
                {members.map(member => {
                  const profile = memberProfiles[member];
                  const name = profile?.display_name?.trim() || profile?.username?.trim();
                  const label = member === session.user_id ? (name ? ui("common.player_you", { "player": name }) : ui("common.you"))
                    : name || ui("common.player_number", { "number": member.replace(/^user-/, '').slice(0, 6) });
                  return <Pressable key={member} accessibilityRole="button" onPress={() => { setRoomPanel(null); setSelectedMember({ user_id: member, display_name: name || label, username: profile?.username, avatar_url: profile?.avatar_url }); }} accessibilityLabel={`${label}, ${online ? ui("rooms.online") : ui("rooms.offline")}`} style={styles.member}>
                    <View style={styles.avatar}><PlayerAvatar size={30} uri={profile?.avatar_url ?? undefined}/>{online && <View style={{ position: 'absolute', bottom: -1, right: -1, width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: colors.surface, backgroundColor: colors.success }} />}</View>
                    <Text style={[styles.directoryName, !online && { color: colors.textMuted }]}>{label}</Text>
                    <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                  </Pressable>;
                })}
              </View>;
            })}
          </>}
          {roomPanel === 'more' && <>
            <RoomShareActions roomId={room.room_id} menu />
            <Pressable accessibilityRole="button" accessibilityLabel={ui("ledger.ledger_settlements")} onPress={() => setRoomPanel("ledger")} style={{ paddingVertical: 16 }}><View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}><Ionicons name="document-text-outline" size={24} color={colors.accent} /><View style={{ flex: 1, gap: 5 }}><Text style={styles.sectionTitle}>{ui("ledger.ledger_settlements")}</Text><Text style={styles.description}>{ui("rooms.ledger_help")}</Text></View><Ionicons name="chevron-forward" size={18} color={colors.textMuted} /></View></Pressable>
            {current?.creator_id === session?.user_id && <View style={styles.panel}>
              <RoomInvitations key={room.room_id} room={current!} session={session} />
              <Text style={styles.sectionTitle}>{ui("rooms.room_owner_controls")}</Text>
              <Text style={styles.description}>{ui("rooms.delete_help")}</Text>
              {deleteConfirming ? <>
                <Text accessibilityRole="alert" style={styles.description}>{ui("rooms.are_you_sure_this_cannot_be_undone")}</Text>
                <View style={styles.gameTabs}>
                  <Pressable accessibilityRole="button" onPress={() => setDeleteConfirming(false)} style={styles.gameTab}><Text style={styles.tabText}>{ui("common.cancel")}</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.confirm_delete_room")} disabled={busy} onPress={deleteCurrentRoom} style={styles.dangerButton}><Text style={styles.dangerText}>{ui("common.delete_permanently")}</Text></Pressable>
                </View>
              </> : <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.delete_room")} onPress={() => setDeleteConfirming(true)} style={styles.dangerButton}><Text style={styles.dangerText}>{ui("rooms.delete_room")}</Text></Pressable>}
            </View>}
            {current?.creator_id !== session?.user_id && <View style={styles.panel}>
              <Text style={styles.sectionTitle}>{ui("rooms.room_membership")}</Text>
              <Text style={styles.description}>{ui("rooms.leave_help")}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.leave_room_membership")} onPress={() => void leaveMembership()} style={styles.dangerButton}><Text style={styles.dangerText}>{ui("rooms.leave_room")}</Text></Pressable>
            </View>}
      {shared.leaveGameRequired && <View>
        <Text style={styles.subtitle}>{shared.abandonRequired ? ui("common.abandon_room_help") : ui("common.leave_seated_room_help")}</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={async () => {
          setBusy(true); try { await shared.leaveGameAndRoom(); } finally { setBusy(false); }
        }}><Text style={styles.subtitle}>{shared.abandonRequired ? ui("rooms.abandon_match_and_leave_room") : ui("rooms.leave_game_and_room")}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={shared.cancelLeave}><Text style={styles.subtitle}>{ui("rooms.stay_in_room")}</Text></Pressable>
      </View>}
            {form === 'join' && !!(error || shared.error) && <Text activity accessibilityRole="alert" style={styles.error}>{uiLabel(error || shared.error, 'feedback')}</Text>}
          </>}
          {roomPanel === 'ledger' && <RoomLedger roomId={room.room_id} session={session} embedded target={ledgerTarget} />}
        </RoomSheet>}
      </> : <>
        {session && !expired && !invitation && <PublicPlay practiceAlerts={practiceAlerts} key={session.token} session={session} viewing={publicPlay}
          onOpen={() => setLobbyTab('find')} onBack={() => setLobbyTab('home')} />}
        {session && !expired && lobbyTab === 'home' && <>
          {resumeCards}
          {practice && <Practice key={session.token} userId={session.user_id} name={greetingName}
            avatar={greetingIdentity?.user_id === session.user_id ? greetingIdentity.avatar_url : undefined} onExit={()=>setPractice(false)}
            online={{feed:practiceAlerts,open:target=>{
              setPractice(false);
              if(target)setCodeInvitation(target);
              else setLobbyTab('find');
            }}} />}
          <PlayModePicker onPractice={()=>setPractice(true)} onFind={() => setLobbyTab('find')} onFriends={() => setLobbyTab('games')} />
        </>}
        {session && !expired && (lobbyTab === 'games' || lobbyTab === 'rooms' || lobbyTab === 'createJoin') && <View style={styles.hero}>
          <View style={{flexDirection: 'row', alignItems: 'center'}}>
            <Pressable testID="friends-family-back" accessibilityRole="button" accessibilityLabel={ui('common.back')}
              onPress={() => setLobbyTab('home')} style={{minWidth: 44, minHeight: 44, justifyContent: 'center'}}>
              <Ionicons name="chevron-back" size={25} color={colors.text}/>
            </Pressable>
            <Text accessibilityRole="header" style={{flex: 1, fontFamily: fonts.editorial, fontSize: typography.pageTitle, color: colors.text}}>
              {ui('rooms.friends_and_family')}
            </Text>
          </View>
          <View accessibilityRole="tablist" style={styles.lobbyTabs}>
            {([["games", ui("rooms.play")], ['rooms', ui("rooms.rooms")], ["createJoin", ui("rooms.create_or_join")]] as const).map(([value, label]) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: lobbyTab === value }} onPress={() => setLobbyTab(value)} style={[styles.lobbyTab, {flexBasis: 100 * fontScale}]}><Text style={[styles.lobbyTabText, lobbyTab === value && styles.activeLobbyTabText]}>{label}</Text>{lobbyTab === value && <View style={styles.activeLobbyTab} />}</Pressable>)}
          </View>
        </View>}
        {!session && <View style={[styles.panel, {padding: 18}]}>
          <AuthBackButton disabled={shared.loggingIn} onPress={() => accountFormOpen ? setAccountFormOpen(false) : onExit()} />
          <Text accessibilityRole="header" style={styles.heading}>{authMode === 'signup' ? ui("common.create_your_account") : ui("common.welcome_back")}</Text>
          <View style={styles.gameTabs}>
            {([['signin', ui("common.sign_in")], ['signup', ui("common.sign_up")]] as const).map(([value, label]) =>
              <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: authMode === value }}
                onPress={() => { setAuthMode(value); setAccountFormOpen(false); setConfirmPassword(''); setRulesAccepted(false); setError(''); }} style={[styles.gameTab, authMode === value && styles.selectedTab]}>
                <Text style={[styles.tabText, authMode === value && styles.selectedTabText]}>{label}</Text>
              </Pressable>)}
          </View>
          {!accountFormOpen ? <AuthMethodChoices signup={authMode === 'signup'} disabled={shared.loggingIn} onContinue={() => setAccountFormOpen(true)} /> : <>
            <Text style={styles.subtitle}>{authMode === 'signup'
              ? ui("common.signup_description")
              : ui("common.signin_description")}</Text>
            <FormInput ref={usernameInput} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passwordInput.current?.focus()} accessibilityLabel={ui(authMode === 'signup' ? "common.username" : "common.username_or_email")} placeholder={ui(authMode === 'signup' ? "common.username" : "common.username_or_email")} placeholderTextColor={colors.textMuted}
              value={username} onChangeText={setUsername} maxLength={authMode === 'signup' ? 32 : 254} editable={!shared.loggingIn}
              autoCapitalize="none" autoCorrect={false} textContentType="username" style={styles.input} />
            {authMode === 'signup' && <SignupValidation field="username" value={username}/>}
            <FormInput ref={passwordInput} accessibilityLabel={ui("common.password")} placeholder={ui("common.password")} placeholderTextColor={colors.textMuted}
              value={password} onChangeText={setPassword} maskWhenBlurred={authMode === 'signup'} maxLength={128} editable={!shared.loggingIn}
              secureTextEntry textContentType={authMode === 'signup' ? 'newPassword' : 'password'} style={styles.input}
              returnKeyType={authMode === 'signup' ? 'next' : 'go'} submitBehavior="submit" onSubmitEditing={() => {
                if (authMode === 'signup') confirmPasswordInput.current?.focus();
                else submitAccount();
              }} />
            {authMode === 'signup' && <SignupValidation field="password" value={password}/>}
            {authMode === 'signin' && <ForgotPassword />}
            {authMode === 'signup' && <>
              <FormInput ref={confirmPasswordInput} accessibilityLabel={ui("common.confirm_password")} aria-required
                placeholder={ui("common.confirm_password")} placeholderTextColor={colors.textMuted}
                value={confirmPassword} onChangeText={setConfirmPassword} maskWhenBlurred maxLength={128} editable={!shared.loggingIn}
                secureTextEntry textContentType="newPassword" autoCapitalize="none" autoCorrect={false}
                style={styles.input} returnKeyType="go" onSubmitEditing={submitAccount} />
              <SignupValidation field="confirm" value={confirmPassword} password={password}/>
            </>}
            {authMode === 'signup' && <>
              <FormInput accessibilityLabel={ui('common.email')} accessibilityHint={ui('common.signup_email_help')}
                placeholder={ui('common.signup_email_optional')} value={email} onChangeText={setEmail} maxLength={254}
                editable={!shared.loggingIn} keyboardType="email-address" textContentType="emailAddress"
                autoCapitalize="none" autoCorrect={false} style={styles.input}
                returnKeyType="done" />
              {!!email.trim() && <SignupValidation field="email" value={email}/>}
              <Text style={styles.description}>{ui('common.signup_email_help')}</Text>
            </>}
            {authMode === 'signup' && <SignupRules accepted={rulesAccepted} onChange={setRulesAccepted} disabled={shared.loggingIn} />}
            {authMode !== 'signup' && <Text style={styles.description}>{ui("common.account_requirements")}</Text>}

          </>}
        </View>}
        {session && !expired && lobbyTab==='rooms'&&<View accessibilityRole="tablist" style={styles.gameTabs}>
          {(['own','friends'] as const).map(value=><Pressable key={value} accessibilityRole="tab" accessibilityState={{selected:roomTab===value}} onPress={()=>setRoomTab(value)} style={[styles.gameTab,roomTab===value&&styles.selectedTab]}><Text style={[styles.tabText,roomTab===value&&styles.selectedTabText]}>{ui(value==='own'?'rooms.your_rooms':'rooms.friends_rooms')}</Text></Pressable>)}
        </View>}
        {((lobbyTab === 'rooms' && roomTab==='own') || lobbyTab === 'createJoin') && <View style={[styles.columns, !session && { marginTop: 24 }]}>
          {session && !expired && lobbyTab === 'createJoin' && <>
          <View style={styles.quickActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.create_room")} onPress={() => { setForm("create"); setRoomToolsOpen(true); }} style={styles.primaryAction}><Text style={styles.primaryActionText}>{ui("rooms.create_room_2")}</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.join_with_code")} onPress={() => { setForm("join"); setRoomToolsOpen(true); }} style={styles.secondaryAction}><Text style={styles.secondaryActionText}>{ui("rooms.join_with_code")}</Text></Pressable>
          </View>
          </>}
          {roomToolsOpen && <RoomSheet visible presentation="dialog" title={form === 'create' ? ui("rooms.create_room") : ui("rooms.join_with_code")} closeLabel={ui("common.close_room_form")} onClose={() => setRoomToolsOpen(false)}>
            {form === 'create' ? <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <FormInput accessibilityLabel={ui("rooms.room_name")} value={name} onChangeText={setName} maxLength={60} placeholder={ui("common.friday_friends")} placeholderTextColor={colors.textMuted} style={[styles.input, { flex: 1, minWidth: 0 }]} editable={!busy} />
                <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.create_room")} disabled={!session || busy || roomCreating || expired || !name.trim()} accessibilityState={{ disabled: !session || busy || roomCreating || expired || !name.trim() }} onPress={createRoom} style={[styles.button, { backgroundColor: colors.primary }, (!session || busy || expired || !name.trim()) && styles.disabled]}><Text style={[styles.buttonText, { color: colors.onPrimary }]}>{ui("rooms.create")}</Text></Pressable>
              </View>
              {!!(error || shared.error) && <Text activity accessibilityRole="alert" style={styles.error}>{uiLabel(error || shared.error, 'feedback')}</Text>}

              {<>
              <Text style={styles.sectionTitle}>{ui("rooms.invite_people_optional")}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><FormInput accessibilityLabel={ui("rooms.find_people_to_invite_to_room")} value={roomInviteQuery} onChangeText={setRoomInviteQuery} maxLength={64} placeholder={ui("rooms.name_username_or_user_id")} placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void searchRoomDirectory()} style={[styles.input, { flex: 1, minWidth: 0 }]} />
              <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.search_directory")} disabled={roomInviteSearching || roomInviteQuery.trim().length < 2} onPress={() => void searchRoomDirectory()} style={[styles.button, (roomInviteSearching || roomInviteQuery.trim().length < 2) && styles.disabled]}><Text style={styles.buttonText}>{roomInviteSearching ? '…' : ui("common.search")}</Text></Pressable></View>
              {!!roomInvitees.length && <View>{roomInvitees.map(player => <Pressable key={player.user_id} accessibilityRole="button" accessibilityLabel={ui("rooms.remove_player", { "player": player.display_name || player.username || player.user_id })} onPress={() => setRoomInvitees(current => current.filter(item => item.user_id !== player.user_id))} style={styles.gameTab}><Text style={styles.tabText}>{ui("common.player_remove", { "player": player.display_name || player.username || player.user_id })}</Text></Pressable>)}</View>}
              {!!roomInviteResults.length && <View>{roomInviteResults.filter(player => !roomInvitees.some(selected => selected.user_id === player.user_id)).map(player => <Pressable key={player.user_id} accessibilityRole="button" accessibilityLabel={ui("rooms.invite_player_to_room", { "player": player.display_name || player.username || player.user_id })} onPress={() => setRoomInvitees(current => [...current, player])} style={styles.gameTab}><Text style={styles.directoryName}>{player.display_name || player.username || ui("common.player")}</Text><Text style={styles.description}>{player.username ? `@${player.username} · ` : ''}{player.user_id}</Text></Pressable>)}</View>}
              {!!roomInviteError && <Text accessibilityRole="alert" style={styles.error}>{roomInviteError}</Text>}
              </>}

            </> : <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><FormInput accessibilityLabel={ui("rooms.room_or_table_code")} returnKeyType="go" onSubmitEditing={joinByCode} value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} maxLength={2048} placeholder={ui("common.code_placeholder")} placeholderTextColor={colors.textMuted} style={[styles.input, { flex: 1, minWidth: 0 }]} editable={!busy} />
              <Pressable accessibilityRole="button" accessibilityLabel={ui("rooms.join_room")} disabled={!session || busy || expired || !code.trim()} accessibilityState={{ disabled: !session || busy || expired || !code.trim() }} onPress={joinByCode} style={[styles.button, { backgroundColor: colors.primary }, (!session || busy || expired) && styles.disabled]}><Text style={[styles.buttonText, { color: colors.onPrimary }]}>{ui("rooms.join")}</Text></Pressable></View>
            </>}
            {form === 'join' && !!(error || shared.error) && <Text activity accessibilityRole="alert" style={styles.error}>{uiLabel(error || shared.error, 'feedback')}</Text>}
            {busy && <Text accessibilityLiveRegion="polite" style={styles.description}>{ui("rooms.entering_room")}</Text>}
          </RoomSheet>}
          {session && !expired && lobbyTab === 'rooms' && <>
            {resumeCards}
            <Text accessibilityRole="header" style={styles.sectionTitle}>{ui("rooms.rooms_you_created")}</Text>
            {!ownedRooms.length && <Text style={styles.description}>{ui("rooms.you_haven_t_created_a_room_yet")}</Text>}
            <CreationCards runtime={shared.runtime} kind="room"/>
            <View style={styles.roomGrid}>{ownedRooms.map(roomCard)}</View>
            {!!joinedRooms.length && <>
              <Text accessibilityRole="header" style={styles.sectionTitle}>{ui("rooms.joined_rooms")}</Text>
              <View style={styles.roomGrid}>{joinedRooms.map(roomCard)}</View>
            </>}
          </>}
        </View>}
        {session && !expired && lobbyTab === 'rooms' && roomTab === 'friends' && <View style={styles.columns}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{ui("rooms.friends_public_rooms")}</Text>
          <View style={styles.roomGrid}>{friendRooms.map(roomCard)}</View>
          {!friendRooms.length && <Text style={styles.description}>{ui("rooms.your_friends_haven_t_made_any_rooms_public_yet")}</Text>}
          <Pressable accessibilityRole="button" onPress={() => setPublicRoomsOpen(true)} style={styles.textButton}><Text style={styles.enterText}>{ui("common.browse_public_arrow")}</Text></Pressable>
        </View>}
        <RoomSheet visible={publicRoomsOpen} title={ui("rooms.public_rooms")} closeLabel={ui("common.close_public_rooms")} onClose={() => setPublicRoomsOpen(false)}>
          <View style={styles.roomGrid}>{publicRooms.map(roomCard)}</View>
          {!publicRooms.length && <Text style={styles.description}>{ui("rooms.no_public_rooms_yet")}</Text>}
        </RoomSheet>
        {session && !expired && <RetainedLobbyTab key={session.user_id+':'+session.token+'-chat'} active={lobbyTab==='chat'}><FriendsPanel active={lobbyTab==='chat'} key={session.user_id + '-chat'} session={session} onlineOnly initialPlayerId={chatPlayer} initialRequestId={chatRequestId} onInitialOpen={()=>{if(invitation?.otherUserId===chatPlayer)clearInvitation();}} /></RetainedLobbyTab>}
        {session && !expired && <RetainedLobbyTab key={session.user_id+':'+session.token+'-ledger'} active={lobbyTab==='ledger'}><LobbyLedger active={lobbyTab==='ledger'} session={session} onOpenRoom={target => { requestedPanel.current = {roomId:target.room_id,panel:'ledger'}; setLinkedMatch(undefined); setLinkedEntry(undefined); setTransferring(false); enterRoom(target); }} /></RetainedLobbyTab>}
        {session && !expired && lobbyTab === 'players' && <View style={styles.playersArea}>
          <FriendsPanel session={session} initialFriendId={friendNotification} friendLimit={friendNotification?undefined:6} />
        </View>}
        {session && !expired && <RetainedLobbyTab key={session.user_id+':'+session.token+'-games'} active={lobbyTab==='games'}><ActiveGames openHatterika={async table=>{
          if(busy||roomOperationPending.current)return;
          const memberRoom=enterRooms.find(item=>item.room_id===table.room_id);
          const target=memberRoom ?? {room_id:table.room_id,name:table.name,members:table.seated?[session.user_id]:[]};
          roomOperationPending.current=true;setBusy(true);
          try{
            setLinkedMatch(undefined);setLinkedEntry(undefined);
            // A reservation already confirms membership, even while the room list loads.
            if(table.seated || memberRoom) enterRoom(target);
            else if(!await shared.joinRoom(target))return;
            if(isCurrentSession(apiUrl,session))setHatterikaRoom(target);
          }finally{roomOperationPending.current=false;setBusy(false);}
        }} active={lobbyTab==='games'} runtime={shared.runtime} activity={shared.runtime?.root} onCreateTable={() => setCreateTableOpen(true)} onBrowseRooms={() => {setLobbyTab('rooms');setRoomTab('friends');}} session={session} busy={busy} enter={(table, action) => void enterActiveTable(table, action)} /></RetainedLobbyTab>}

      </>}
    </View>
  </FormScrollView>
  {session&&!expired&&<HatterikaRoom key={session.user_id} session={session} room={hatterikaRoom}
    close={()=>setHatterikaRoom(undefined)} />}
  {session&&!expired&&<CreateTableSheet visible={createTableOpen} runtime={shared.runtime} session={session} rooms={ownedRooms} playerName={greetingName??''} roomActions={shared.roomActions} onClose={()=>setCreateTableOpen(false)} onHatterika={target=>{
    setLinkedMatch(undefined);
    setLinkedEntry(undefined);
    setHatterikaRoom(target);
    if(!enterRooms.some(item=>item.room_id===target.room_id))shared.createdRoom(target);
    enterRoom(target);
  }} onCreated={(created,game,match,initialView)=>{
    setCreateTableOpen(false);setLinkedMatch(match);setLinkedEntry({matchId:match,action:'watch',initialView});enterRoom(created,game);
  }}/>}
  {session && <ProfileModal visible={lobbyProfileOpen} onClose={() => setLobbyProfileOpen(false)}>
    <ProfileScreen session={session} personal={personal} onBack={() => setLobbyProfileOpen(false)} onSignOut={signOut} />
  </ProfileModal>}
  {session && !expired && !room && !invitation && !publicPlay && <LobbyNavigation selected={lobbyTab === 'chat' ? 'chat' : lobbyTab === 'players' ? 'friends' : lobbyTab === 'ledger' ? 'ledger' : 'home'}
    onSelect={tab => { if(tab==='chat')void lobbyRules.run(()=>setLobbyTab('chat'));else setLobbyTab(tab==='friends'?'players':tab==='ledger'?'ledger':'home'); }} />}

  {!session && accountFormOpen && <FormFooter><View style={{width: '100%', maxWidth: 424, alignSelf: 'center', gap: 8}}>
            {authMode !== 'signup' && <PolicyLinks />}
            {!!shared.error && <Text accessibilityRole="alert" style={styles.error}>{shared.error}</Text>}
            <Pressable accessibilityRole="button" disabled={authDisabled} accessibilityState={{ disabled: authDisabled }}
              onPress={submitAccount}
              style={[styles.button, { backgroundColor: colors.primary }, authDisabled && styles.disabled]}>
              <Text style={[styles.buttonText, { color: colors.onPrimary }]}>{authMode === 'signup' ? ui("common.create_account") : ui("common.sign_in")}</Text>
            </Pressable></View></FormFooter>}{room && !expired && !invitation && !gameOpen && chat.view}{lobbyRules.view}{transferring&&!gameOpen&&<TableTransfer onBack={returnFromTransfer} />}</KeyboardFrame></HeaderProfileContext.Provider></PushProvider></HeaderHomeContext.Provider>;
}
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  page: { flex: 1 }, container: { alignItems: 'center', paddingHorizontal: 16 }, content: { width: '100%', maxWidth: 1120 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  roomMasthead: { ...gameSeparatorFinish(colors), flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14, paddingVertical: 20, borderBottomWidth: 1, borderColor: colors.border },
  roomIdentity: { flex: 1, minWidth: 0, gap: 5 }, roomTitle: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 36, lineHeight: 42, color: colors.text }, mobileRoomTitle: { fontSize: 27, lineHeight: 33 },
  roomActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  header: { ...gameSeparatorFinish(colors), flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderBottomWidth: 1, borderColor: colors.tableTrim, paddingBottom: 18 },
  brand: { fontFamily: fonts.body, fontSize: 26, color: colors.accent }, textButton: { minHeight: 44, justifyContent: 'center' }, lightText: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent },
  hero: { paddingTop: 12, paddingBottom: 12, gap: 8 }, eyebrow: { fontFamily: fonts.medium, fontSize: 9, letterSpacing: 0, color: colors.accent }, title: { ...gameHeadingFinish(colors), fontFamily: fonts.editorial, fontSize: 22, lineHeight: 29, color: colors.text }, mobileTitle: { fontSize: 22, lineHeight: 29 }, subtitle: { fontFamily: fonts.body, fontSize: 13, lineHeight: 23, color: colors.textMuted },
  readyPrompt: { fontFamily: fonts.medium, fontSize: 18, lineHeight: 25, color: colors.textMuted },
  quickActions: { flexDirection: 'row', gap: 10, marginTop: 8 }, primaryAction: { ...gameControlFinish(colors), flex: 1, minHeight: 54, borderRadius: radii.medium, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }, primaryActionText: { fontFamily: fonts.medium, fontSize: 13, color: colors.onPrimary }, secondaryAction: { ...gameControlFinish(colors), flex: 1, minHeight: 54, borderRadius: radii.medium, borderWidth: 1, borderColor: colors.tableTrim, backgroundColor: colors.tableHeader, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }, secondaryActionText: { fontFamily: fonts.medium, fontSize: 13, color: colors.text },
  lobbyTabs: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: 1, borderColor: colors.borderSubtle, marginTop: 8 }, lobbyTab: { flexGrow: 1, flexBasis: 100, maxWidth: '100%', minWidth: 0, alignItems: 'center', minHeight: 64, paddingVertical: 10, paddingHorizontal: 6, justifyContent: 'center' }, activeLobbyTab: { position: 'absolute', bottom: 0, width: '70%', height: 3, borderRadius: 3, backgroundColor: colors.accent }, lobbyTabText: { textAlign: 'center', fontFamily: fonts.medium, fontSize: 15, color: colors.textMuted }, activeLobbyTabText: { color: colors.accent }, playersArea: { marginTop: 4, gap: 14 },
  sectionToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, sectionTitle: { fontFamily: fonts.medium, fontSize: 22, color: colors.text },
  resumeCard: { ...gamePanelFinish(colors), flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, backgroundColor: colors.surfaceSelected, borderRadius: radii.medium },
  resumeTitle: { fontFamily: fonts.medium, fontSize: 16, color: colors.text },
  roomGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  columns: { gap: 14 }, wideColumns: { flexDirection: 'row', alignItems: 'flex-start' }, sideColumn: { gap: 18 }, fixedSide: { width: 330 }, mainColumn: { flex: 1, minWidth: 0 },
  panel: accountStyles(colors).panel, heading: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 22, color: colors.text }, description: { fontFamily: fonts.body, fontSize: 12, lineHeight: 21, color: colors.textMuted },
  gameTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }, gameTab: { ...gameControlFinish(colors), minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: radii.medium, backgroundColor: colors.surface }, selectedTab: { ...gameTabFinish(colors, true) }, tabText: { fontFamily: fonts.medium, fontSize: 12, color: colors.textMuted }, selectedTabText: { color: colors.onCoin }, eyebrowDark: { fontFamily: fonts.medium, fontSize: 9, letterSpacing: 0, color: colors.accent }, gameTitle: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 30, color: colors.text },
  codeBox: { ...gamePanelFinish(colors), backgroundColor: colors.surface, borderRadius: radii.medium, padding: 16, marginVertical: 10, gap: 8 }, codeLabel: { fontFamily: fonts.medium, color: colors.accent, fontSize: 9, letterSpacing: 0 }, code: { fontFamily: fonts.medium, fontSize: 22, letterSpacing: 1, color: colors.text },
  member: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, minHeight: 52 }, avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }, avatarText: { fontFamily: fonts.medium, fontSize: 11, color: colors.accent }, online: { fontFamily: fonts.body, fontSize: 10, color: colors.textMuted, marginLeft: 'auto' },
  input: accountStyles(colors).input,
  button: accountStyles(colors).button, buttonText: accountStyles(colors).buttonText, disabled: { opacity: visualStates.disabledOpacity },
  dangerButton: { ...gameControlFinish(colors), minHeight: 48, borderRadius: radii.medium, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center', padding: 12 }, dangerText: { fontFamily: fonts.medium, color: colors.danger, fontSize: 12 },
  availableRooms: { maxHeight: 420 }, roomRow: { ...gameSeparatorFinish(colors), flexDirection: 'row', gap: 12, alignItems: 'center', borderBottomWidth: 1, borderColor: colors.tableTrim, paddingVertical: 18 }, directoryName: { fontFamily: fonts.medium, fontSize: 14, color: colors.text, flexShrink: 1 }, enterButton: { ...gameControlFinish(colors), minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }, enterText: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent },
  roomRowActions: { alignItems: 'stretch', gap: 4, minWidth: 86 }, rowDangerButton: { ...gameControlFinish(colors), minHeight: 40, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8 },
  comingSoon: { paddingVertical: 24, gap: 10 }, footer: { fontFamily: fonts.body, fontSize: 10, color: colors.textMuted, marginVertical: 24, textAlign: 'center' }, error: { color: colors.danger, fontFamily: fonts.body, fontSize: 12, lineHeight: 20, marginVertical: 12 },
});
