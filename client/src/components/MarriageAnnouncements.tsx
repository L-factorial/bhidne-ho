import {AppText as Text} from './AppText';
import { ui } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { useEffect, useRef, useState } from 'react';
import {AccessibilityInfo, Animated, Pressable, View} from 'react-native';
import { RoomSheet } from './RoomSheet';
import { useTableSocial } from './TableSocial';
import { PlayerAvatar } from './PlayerAvatar';
import { MarriageMeldCards } from './MarriageMeldCards';
import { MarriagePoints } from './MarriageScoring';
import { fonts, gameButtonStyle, useTheme } from '../theme';
import { marriageAnnouncements, type MarriageAnnouncement } from '../multiplayer/marriageAnnouncements';
import type { RoomSnapshot } from '../screens/LiveGameTable';

export function MarriageAnnouncements({ snapshot, suspended = false }: { snapshot: RoomSnapshot; suspended?: boolean }) {
  useUiLanguage();
  const { colors: c } = useTheme();
  const chatOpen = (useTableSocial()?.overlayOpen ?? false) || suspended;
  const pub = snapshot.marriage?.public;
  const viewerId = snapshot.marriage?.private?.player_id;
  const events = pub ? marriageAnnouncements(pub, viewerId) : [];
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<MarriageAnnouncement[]>([]);
  const [review, setReview] = useState<MarriageAnnouncement | null>(null);
  const [tab, setTab] = useState<'cards' | 'results'>('cards');
  const [reduced, setReduced] = useState(true);
  const opacity = useRef(new Animated.Value(1)).current;
  const current = review || queue[0];
  useEffect(() => {
    if (!pub) return;
    // Hydration offers past declarations for review without replaying celebrations.
    const fresh = events.filter(event => seen.current ? !seen.current.has(event.id) : event.kind === 'win');
    if (!seen.current) seen.current = new Set();
    events.forEach(event => seen.current!.add(event.id));
    if (fresh.length) setQueue(previous => fresh.some(e => e.kind === 'win') ? fresh.filter(e => e.kind === 'win') : [...previous, ...fresh]);
  }, [pub, viewerId]);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduced(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { active = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    setTab(current?.kind === 'win' ? 'results' : 'cards');
    opacity.setValue(reduced ? 1 : 0);
    const animation = Animated.timing(opacity, { toValue: 1, duration: reduced ? 0 : 280, useNativeDriver: true });
    animation.start();
    // Keep queued announcements until the player closes chat and can see them.
    if (!current || review || current.kind === 'win' || chatOpen) return () => animation.stop();
    const timer = setTimeout(() => setQueue(previous => previous.filter(e => e.id !== current.id)), 6500);
    return () => { clearTimeout(timer); animation.stop(); };
  }, [current?.id, !!review, reduced, opacity, chatOpen]);
  const close = () => { if (review) setReview(null); else setQueue(previous => previous.slice(1)); };
  const player = snapshot.players?.find(p => String(p.player_id) === current?.playerId);
  const name = player?.display_name || ui("common.player_number", { "number": current?.playerId });
  const win = current?.kind === 'win';
  const initialTunnela = current?.kind === 'tunnela';
  const title = win ? ui("marriage.player_won_the_round", { "player": name }) : initialTunnela ? ui("marriage.player_showed_tunnela_count", { player:name,count:current?.groups.length??0 }) : ui(current?.seenMaal ? "marriage.player_saw_maal" : "marriage.player_showed_cards_for_maal", { player:name });
  const action = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => ({ ...gameButtonStyle(c, 'secondary', pressed), alignItems: 'center' })}><Text style={{ color: c.onTableHeader, fontFamily: fonts.medium }}>{label}</Text></Pressable>;
  const qualifications = events.filter(e => e.kind !== 'win');
  const finish = events.find(e => e.kind === 'win');
  return <>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
      {!!finish && action(ui("marriage.view_winning_hand"), () => setReview(finish))}
    </View>
    <RoomSheet visible={!!current && !chatOpen} title={title} onClose={close} presentation="dialog" testID="marriage-announcement" closeLabel={ui("common.close_table_announcement")}>
      {current && <Animated.View style={{ opacity, gap: 14 }}>
        <View style={{ alignItems: 'center', gap: 8 }}>
          <PlayerAvatar uri={player?.avatar_url} />
          <Text accessibilityLiveRegion="polite" style={{ color: c.accent, fontFamily: fonts.medium, fontSize: win ? 24 : 19, textAlign: 'center' }}>{win ? ui("marriage.round_won") : initialTunnela ? ui("marriage.initial_tunnelas_shown") : ui(current?.seenMaal ? "marriage.maal_seen" : "marriage.player_showed_cards_for_maal", {player:name})}</Text>
          <Text style={{ color: c.text, fontFamily: fonts.body, textAlign: 'center' }}>{name} {win ? current.wonByFold ? ui("marriage.won_because_all_other_players_folded") : current.dublee ? ui("marriage.completed_the_8th_dublee") : ui("marriage.completed_a_winning_hand") : initialTunnela ? ui("marriage.declared_tunnelas_before_play") : current.dublee ? ui("marriage.showed_7_dublees") : ui("marriage.showed_3_sequences_tunnelas")}</Text>
        </View>
        {!!review && !win && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{qualifications.map(event => <View key={event.id}>{action(snapshot.players?.find(p => String(p.player_id) === event.playerId)?.display_name || ui("common.player_number", { "number": event.playerId }), () => setReview(event))}</View>)}</View>}
        {win && <View style={{ flexDirection: 'row', gap: 8 }}>{action(ui("marriage.winning_hand"), () => setTab('cards'))}{action(ui("marriage.round_results"), () => setTab('results'))}</View>}
        {tab === 'results' ? <MarriagePoints snapshot={snapshot} /> : <>
          {win && current.dublee && <View style={{ gap: 8, borderWidth: 2, borderColor: c.attention, padding: 12, borderRadius: 16 }}>
            <Text style={{ color: c.accent, fontFamily: fonts.medium, textAlign: 'center' }}>{ui("marriage.winning_eighth_pair")}</Text>
            {current.winningPair.length ? <MarriageMeldCards groups={[{ meld_type: 'dublee', card_ids: current.winningPair }]} /> : <Text style={{ color: c.textMuted }}>{ui("marriage.winning_pair_unavailable_in_this_snapshot")}</Text>}
          </View>}
          {win && current.dublee && <Text style={{ color: c.textMuted }}>{ui("marriage.seven_previously_shown_dublees")}</Text>}
          <MarriageMeldCards groups={current.groups} />
          {!!current.discard && <View style={{ gap: 8 }}><Text style={{ color: c.accent, fontFamily: fonts.medium }}>{ui("marriage.final_discard")}</Text><MarriageMeldCards groups={[{ meld_type: 'set', card_ids: [current.discard] }]} hideLabels /></View>}
        </>}
        {action(win ? ui("common.continue_to_table") : ui("common.back_to_table"), close)}
      </Animated.View>}
    </RoomSheet>
  </>;
}
