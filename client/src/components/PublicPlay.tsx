import AsyncStorage from '@react-native-async-storage/async-storage';
import {Ionicons} from '@expo/vector-icons';
import {useEffect, useState} from 'react';
import {BackHandler, Pressable, View} from 'react-native';
import {ui} from '../i18n/copy';
import {gameLabel} from '../i18n/display';
import {PublicNicknameDialog} from './PublicNicknameDialog';
import {publicGames, type PublicGame} from '../multiplayer/publicGames';
import {fonts, radii, typography, useTheme} from '../theme';
import {AppText as Text} from './AppText';
import {GameIcon} from './BrandArt';
import type {Session} from '../multiplayer/session';
import {usePublicPlay} from '../multiplayer/usePublicPlay';
import {PublicHatterika} from './PublicHatterika';
import {PublicMatch} from './PublicMatch';
import {ActivityLine} from './ActivityLine';
import {PublicLeaderboard} from './PublicLeaderboard';

export function PublicPlay({session, viewing, onOpen, onBack, practiceAlerts}: {
  practiceAlerts?: import('../practice/alerts').PracticeAlerts;
  session: Session; viewing: boolean; onOpen: () => void; onBack: () => void;
}) {
  const {state, send, error, rejected, busy, expires} = usePublicPlay(session, viewing);
  useEffect(()=>{practiceAlerts?.publicState(state,expires);},[practiceAlerts,state,expires]);
  const nicknameKey = 'bhidne.public-nickname.v1.' + session.user_id;
  const [savedName, setSavedName] = useState<string | null>();
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(nicknameKey).catch(() => null).then(name => {
      if (active) setSavedName(current => current ?? name);
    });
    return () => { active = false; };
  }, [nicknameKey]);
  // Only remember the accepted queue name, including after a recovered join.
  useEffect(() => {
    if (!state?.nickname) return;
    setSavedName(state.nickname);
    void AsyncStorage.setItem(nicknameKey, state.nickname).catch(() => {});
  }, [nicknameKey, state?.nickname]);
  const [now, setNow] = useState(Date.now);
  const status = state?.status;
  const [joining, setJoining] = useState<PublicGame>();
  useEffect(() => {
    if (!viewing || status !== 'idle' || state?.seated_elsewhere) setJoining(undefined);
  }, [viewing, status, state?.seated_elsewhere]);
  useEffect(() => {
    if (!status || status === 'idle' || state?.snapshot || state?.hatterika) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [status]);
  useEffect(() => {
    if (status === 'offered' || status === 'playing') setRankings(false);
  }, [status, viewing]);
  const {colors: c} = useTheme();
  const [rankings, setRankings] = useState(false);
  useEffect(() => {
    if (rankings || !viewing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [rankings, viewing, onBack]);
  const remaining = Math.max(0, Math.ceil((expires - now)/1000));
  const time = String(Math.floor(remaining/60)).padStart(2,'0') + ':' + String(remaining%60).padStart(2,'0');
  const feedback = error ? ui('rooms.public_error') : rejected ? ui('rooms.public_rejected') : '';
  const button = (text:string, action:()=>void, secondary=false, disabled=false) =>
    <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={action}
      style={({pressed}) => ({minHeight:48, padding:12, borderRadius:radii.medium, justifyContent:'center',
        opacity: busy || disabled ? .5 : pressed ? .8 : 1, backgroundColor:secondary ? c.surfaceSelected : c.primary})}>
      <Text style={{fontFamily:fonts.medium,textAlign:'center',color:secondary ? c.accent : c.onPrimary}}>{text}</Text>
    </Pressable>;
  if (!viewing) return !status || status==='idle' ? null : <View style={{marginTop:10}}>
    {button(status==='offered' ? ui('rooms.public_offered')+' · '+time : ui('rooms.public_resume'),onOpen)}
  </View>;
  const match = state?.hatterika
    ? <PublicHatterika key={state.match_id} table={state.hatterika} busy={busy} error={feedback} send={send}/>
    : state?.snapshot
      ? <PublicMatch key={state.match_id} snapshot={state.snapshot} busy={busy} error={feedback} send={send}/>
      : null;
  // Keep the destination laid out while the native match modal dismisses.
  const showGames = status === 'idle' || !!match;
  return <>
    <View testID="public-play" pointerEvents={match ? 'none' : 'auto'} accessibilityElementsHidden={!!match}
      importantForAccessibility={match ? 'no-hide-descendants' : 'auto'} aria-hidden={!!match}
      style={{width: '100%', maxWidth: 560, alignSelf: 'center', gap: 16, paddingVertical: 16}}>
    {rankings && !match ? <PublicLeaderboard session={session} onBack={() => setRankings(false)}/> : <>
      <View style={{flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap'}}>
        <ActivityLine placement="header" active={!match && (!state || busy)} />
        <Pressable accessibilityRole="button" accessibilityLabel={ui('common.back')} onPress={onBack}
          style={{minHeight: 44, minWidth: 44, justifyContent: 'center'}}>
          <Ionicons name="chevron-back" size={25} color={c.text}/>
        </Pressable>
        <Text accessibilityRole="header" style={{flexGrow: 1, fontFamily: fonts.editorial, color: c.text, fontSize: typography.pageTitle}}>{ui('rooms.public_play')}</Text>
        {showGames && <Pressable accessibilityRole="button" onPress={() => setRankings(true)}
          style={{minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6}}>
          <Ionicons name="trophy-outline" size={20} color={c.accent} accessible={false}/>
          <Text style={{color: c.accent, fontFamily: fonts.medium}}>{ui('rooms.rankings')}</Text>
        </Pressable>}
      </View>
      {!match && !!feedback && <Text accessibilityRole="alert" style={{color:c.danger}}>{feedback}</Text>}
      {showGames && <Text style={{color:c.textMuted}}>{ui('rooms.public_rules')}</Text>}
      {state?.seated_elsewhere && <Text accessibilityRole="alert" style={{color:c.warning}}>{ui('feedback.leave_first')}</Text>}
      {joining && savedName !== undefined && !state?.seated_elsewhere && status==='idle' && <PublicNicknameDialog initialName={savedName} game={joining} busy={busy}
        onJoin={(nickname,id) => send('join',{game:joining,id,nickname})}
        onClose={() => setJoining(undefined)}/>}
      {status==='abandoned' && <>
        <Text style={{color:c.text}}>{ui('rooms.public_abandoned')}</Text>
        {button(ui('rooms.back_to_public_play'),()=>void send('exit',{match_id:state?.match_id}))}
      </>}
      {state && publicGames.filter(game => showGames || game===state.game).map(game => {
        const capacity = game==='callbreak' ? 4 : 5;
        const count = state.size || state.waiting?.[game] || 0;
        const label = status==='offered' ? ui('rooms.public_offered') : status==='confirmed' ? ui('rooms.public_confirmed')
          : status==='cooldown' ? ui('rooms.public_cooldown') : status==='starting' ? ui('rooms.public_starting') : ui('rooms.public_queued');
        return <View key={game} testID={'public-'+game} style={{backgroundColor:c.surface,padding:16,gap:16,
          borderRadius:radii.large,borderColor:c.tableTrim,borderWidth:1}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
            <GameIcon game={game} size={54}/>
            <View style={{flex:1,gap:4}}>
              <Text accessibilityRole="header" style={{fontSize:22,color:c.text,fontFamily:fonts.editorial}}>{gameLabel(game)}</Text>
              <Text style={{color:c.textMuted}}>{ui(game==='hatterika'?'hatterika.seats':game==='marriage'?'rooms.public_marriage_players':'rooms.public_callbreak_players')}</Text>
            </View>
          </View>
          <View style={{flexDirection:'row',gap:6,flexWrap:'wrap',alignItems:'center'}}>
            {Array.from({length:capacity},(_,i)=><View key={i} style={{width:28,height:28,borderRadius:14,borderWidth:1.5,
              alignItems:'center',justifyContent:'center',borderColor:i<count?c.accent:c.border}}>
              {i<count && <Ionicons name={i<(state.confirmed||0)?'checkmark':'person'} size={16} color={c.textMuted}/>}
            </View>)}
            <Text style={{color:c.textMuted,marginLeft:'auto'}}>{state.size ? ui('rooms.public_confirmations',{size:state.size,confirmed:state.confirmed}) : ui('rooms.public_waiting',{countText:String(count)})}</Text>
          </View>
          {showGames ? button(ui('rooms.find_game',{game:gameLabel(game)}),()=>setJoining(game),false,error || !!state.seated_elsewhere) : <>
            {!!state.nickname && <Text style={{color:c.textMuted,textAlign:'center'}}>{ui('rooms.public_playing_as',{name:state.nickname})}</Text>}
            <Text accessibilityLiveRegion="polite" style={{color:c.text,fontFamily:fonts.editorial,fontSize:20,textAlign:'center'}}>{label}</Text>
            {status==='queued' && <Text style={{color:c.textMuted,textAlign:'center'}}>{ui('rooms.public_position',{position:state.position})}</Text>}
            {status!=='starting' && !(status==='confirmed' && game==='callbreak') && <>
              <Text style={{color:c.textMuted,textAlign:'center'}}>{ui(status==='queued'?'rooms.public_expires':status==='offered'?'rooms.public_confirm_by':'rooms.public_remaining')}</Text>
              <Text style={{color:c.accent,fontFamily:fonts.medium,fontSize:32,textAlign:'center'}}>{time}</Text>
            </>}
            {status==='offered' && button(ui('rooms.public_ready'),()=>void send('accept',{game,id:state.offer_id}),false,remaining===0)}
            {(status!=='starting' || state.can_cancel_start) && button(ui(status==='offered'?'common.decline':'rooms.public_cancel'),()=>void send(
              status==='offered'?'decline':'leave',{game,id:status==='offered'?state.offer_id:state.request_id}),true)}
          </>}
        </View>;
      })}
    </>}
    </View>
    {match}
  </>;
}
