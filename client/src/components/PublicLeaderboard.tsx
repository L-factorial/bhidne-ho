import {Ionicons} from '@expo/vector-icons';
import {useEffect, useState} from 'react';
import {BackHandler, Pressable, View} from 'react-native';
import {ui} from '../i18n/copy';
import {gameLabel} from '../i18n/display';
import {publicGames, type PublicGame} from '../multiplayer/publicGames';
import {fonts, radii, typography, useTheme} from '../theme';
import {AppText as Text} from './AppText';
import {GameIcon} from './BrandArt';
import {ActivityLine} from './ActivityLine';
import {sharedRequest} from '../multiplayer/api';
import type {Session} from '../multiplayer/session';

const periods = ['weekly', 'monthly', 'all'] as const;
type Period = typeof periods[number];
type Standing = {
  rank: number|null; name: string|null; games: number; total: number; rating: number; gain: number;
  tier: 'bronze'|'silver'|'gold'|'platinum'|'diamond'|'master'|'grandmaster';
};
type Board = {leaders: Standing[]; me: Standing; qualifying_games: number};
const signed = (n:number) => n>0 ? '+'+n : String(n);

export function PublicLeaderboard({session, onBack}: {session: Session; onBack: () => void}) {
  const {colors: c} = useTheme();
  const [game, setGame] = useState<PublicGame>('marriage');
  const [period, setPeriod] = useState<Period>('all');
  const [reload, setReload] = useState(0);
  const [board, setBoard] = useState<Board|null>();
  useEffect(() => {
    const controller = new AbortController();
    setBoard(undefined);
    sharedRequest<Board>('/distributed/public-play/leaderboard?game='+game+'&period='+period,
      session, undefined, controller.signal).then(data => {
        if (!controller.signal.aborted) setBoard(data?.me && Array.isArray(data.leaders) ? data : null);
      }).catch(() => { if (!controller.signal.aborted) setBoard(null); });
    return () => controller.abort();
  }, [session.token, game, period, reload]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  return <View testID="public-leaderboard" style={{gap: 16}}>
    <View style={{flexDirection: 'row', alignItems: 'center'}}>
      <Pressable accessibilityRole="button" accessibilityLabel={ui('common.back')} onPress={onBack}
        style={{minHeight: 44, minWidth: 44, justifyContent: 'center'}}>
        <Ionicons name="chevron-back" size={25} color={c.text}/>
      </Pressable>
      <Text accessibilityRole="header" style={{flex: 1, color: c.text, fontFamily: fonts.editorial, fontSize: typography.pageTitle}}>
        {ui('rooms.leaderboard')}
      </Text>
      <Ionicons name="trophy-outline" size={24} color={c.accent} accessible={false}/>
    </View>
    <View accessibilityRole="tablist" style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
      {publicGames.map(kind => {
        const selected = game === kind;
        return <Pressable key={kind} accessibilityRole="tab" accessibilityLabel={gameLabel(kind)}
          accessibilityState={{selected}} aria-selected={selected} onPress={() => setGame(kind)}
          style={{flexGrow: 1, flexBasis: 130, minHeight: 60, flexDirection: 'row', alignItems: 'center',
            justifyContent: 'center', gap: 8, padding: 8, borderRadius: radii.medium, borderWidth: 1,
            borderColor: selected ? c.tableTrim : c.borderSubtle, backgroundColor: selected ? c.surfaceSelected : c.surface}}>
          <GameIcon game={kind} size={32}/>
          <Text style={{flexShrink: 1, fontFamily: fonts.medium, color: selected ? c.accent : c.textMuted}}>{gameLabel(kind)}</Text>
        </Pressable>;
      })}
    </View>
    <View accessibilityRole="tablist" style={{flexDirection:'row',gap:4}}>
      {periods.map(value => <Pressable key={value} accessibilityRole="tab" aria-selected={period===value}
        accessibilityState={{selected:period===value}} onPress={()=>setPeriod(value)}
        style={{flex:1,minHeight:44,alignItems:'center',justifyContent:'center',borderBottomWidth:2,
          borderColor:period===value?c.accent:c.borderSubtle}}>
        <Text style={{color:period===value?c.accent:c.textMuted,fontFamily:fonts.medium}}>
          {ui(`rooms.period_${value}`)}
        </Text>
      </Pressable>)}
    </View>
    {board === undefined ? <ActivityLine/> : board === null ?
      <Pressable accessibilityRole="button" onPress={()=>setReload(n=>n+1)} style={{padding:16}}>
        <Text style={{color:c.accent,textAlign:'center'}}>{ui('rooms.rank_error')} · {ui('common.retry')}</Text>
      </Pressable> : <>
      <View testID="my-standing" style={{gap:6,padding:16,backgroundColor:c.surfaceSelected,
        borderRadius:radii.large,borderWidth:1,borderColor:c.tableTrim}}>
        <View style={{flexDirection:'row',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
          <Text style={{color:c.text,fontFamily:fonts.medium}}>{ui('rooms.your_rank')}</Text>
          <Text style={{color:c.accent,fontFamily:fonts.medium}}>{board.me.rank ? '#'+board.me.rank : ui('rooms.unranked')}</Text>
        </View>
        {!!board.me.name && <Text style={{color:c.textMuted}}>{board.me.name}</Text>}
        <Text style={{color:c.text,fontFamily:fonts.editorial,fontSize:21}}>
          {board.me.rating} · {ui(`rooms.tier_${board.me.tier}`)}
        </Text>
        {period!=='all' && <Text style={{color:c.text}}>{ui('rooms.rating_gain')} {signed(board.me.gain)} · {ui('common.games')} {board.me.games}</Text>}
        {board.me.total < board.qualifying_games && <Text style={{color:c.textMuted}}>
          {ui('rooms.provisional_progress',{played:board.me.total,required:board.qualifying_games})}
        </Text>}
      </View>
      {period!=='all' && <Text style={{color:c.textMuted}}>{ui('rooms.period_help')}</Text>}
      <View style={{borderRadius:radii.large,overflow:'hidden',backgroundColor:c.surface,borderColor:c.borderSubtle,borderWidth:1}}>
        <View style={{flexDirection:'row',alignItems:'center',padding:12,gap:6}}>
          <Text style={{width:38,color:c.textMuted,fontSize:13}}>{ui('rooms.rank')}</Text>
          <Text style={{flex:1,color:c.textMuted,fontSize:13}}>{ui('common.player')}</Text>
          <Text style={{width:54,textAlign:'right',color:c.textMuted,fontSize:13}}>{ui('common.games')}</Text>
          <Text style={{width:56,textAlign:'right',color:c.textMuted,fontSize:13}}>{ui(period==='all'?'rooms.rating':'rooms.rating_gain')}</Text>
        </View>
        {board.leaders.map(row => <View key={row.name} style={{flexDirection:'row',alignItems:'center',gap:6,padding:12,
          borderTopWidth:1,borderColor:c.borderSubtle,backgroundColor:row.name===board.me.name?c.surfaceSelected:undefined}}>
          <Text style={{width:38,color:c.accent,fontFamily:fonts.medium}}>#{row.rank}</Text>
          <View style={{flex:1,gap:3}}>
            <Text style={{color:c.text,fontFamily:fonts.medium}}>{row.name}</Text>
            <Text style={{color:c.textMuted,fontSize:13}}>{ui(`rooms.tier_${row.tier}`)}</Text>
          </View>
          <Text style={{width:54,textAlign:'right',color:c.text}}>{row.games}</Text>
          <Text style={{width:56,textAlign:'right',color:c.accent,fontFamily:fonts.medium}}>
            {period==='all'?row.rating:signed(row.gain)}
          </Text>
        </View>)}
        {!board.leaders.length && <View style={{alignItems:'center',gap:12,padding:20}}>
          <Ionicons name="podium-outline" size={48} color={c.accent} accessible={false}/>
          <Text accessibilityLiveRegion="polite" style={{color:c.text,fontSize:19,textAlign:'center',fontFamily:fonts.editorial}}>
            {ui('rooms.empty_standings',{game:gameLabel(game)})}
          </Text>
          <Text style={{color:c.textMuted,textAlign:'center'}}>{ui('rooms.rankings_help',{game:gameLabel(game),required:board.qualifying_games})}</Text>
        </View>}
      </View>
      {game==='hatterika' && <Text style={{color:c.textMuted}}>{ui('hatterika.ranking')}</Text>}
    </>}
    <Pressable accessibilityRole="button" onPress={onBack}
      style={({pressed}) => ({minHeight: 50, padding: 12, justifyContent: 'center', alignItems: 'center',
        borderRadius: radii.medium, backgroundColor: c.primary, opacity: pressed ? 0.8 : 1})}>
      <Text style={{color: c.onPrimary, fontFamily: fonts.medium, fontSize: 16}}>{ui('rooms.back_to_public_play')}</Text>
    </Pressable>
  </View>;
}
