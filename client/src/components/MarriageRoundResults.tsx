import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ui, uiLabel } from '../i18n/copy';
import { useUiLanguage } from '../i18n/useUiLanguage';
import type { MarriageScores } from '../multiplayer/marriage';
import type { RoomSnapshot } from '../screens/LiveGameTable';
import { fonts, radii, useTheme } from '../theme';
import { AppText as Text } from './AppText';
import { MarriageMeldCards, shownHeading } from './MarriageMeldCards';
import { PlayerAvatar } from './PlayerAvatar';

type Props = { snapshot: RoomSnapshot; scores: MarriageScores };
type Score = MarriageScores['players'][number];
const signed = (n: number) => n > 0 ? `+${n}` : String(n);

export function MarriageRoundResults({ snapshot, scores }: Props) {
  useUiLanguage();
  const compact = useWindowDimensions().width < 360;
  const { colors: c } = useTheme();
  return <>
    <View testID="round-results-table" style={{ backgroundColor: c.surface, borderColor: c.tableTrim, borderWidth: 1, borderRadius: radii.large, overflow: 'hidden' }}>
      <View style={[s.row, { paddingVertical: 16, flexWrap: 'wrap', justifyContent: 'space-between' }]}>
        <Text accessibilityRole="header" style={{ fontSize: compact ? 16 : 18 }}>{ui('flush.round_complete')}</Text>
        <Text style={{ color: c.warning, backgroundColor: c.warningSoft, padding: 6, borderRadius: 8 }}>
          {ui('marriage.round_maal', { points: scores.total_maal })}
        </Text>
      </View>
      <View style={[s.row, { backgroundColor: c.surfaceRaised, paddingVertical: 8 }]}>
        <Text style={{ flex: 1, color: c.textMuted }}>{ui('common.player')}</Text>
        <Text style={[s.maal, { color: c.textMuted }]}>{ui('marriage.maal')}</Text>
        <Text style={[s.points, { color: c.textMuted }]}>{ui('marriage.points')}</Text>
        <View style={{ width: 16 }} />
      </View>
      {scores.players.map(score => <PlayerRow key={score.player_id} snapshot={snapshot} scores={scores} score={score} compact={compact} />)}
    </View>
    <Text style={{ color: c.textMuted, textAlign: 'center' }}>{ui('marriage.tap_for_points')}</Text>
  </>;
}

function PlayerRow({ snapshot, scores, score, compact }: Props & { score: Score; compact: boolean }) {
  const { colors: c } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const id = score.player_id;
  const player = snapshot.players?.find(p => String(p.player_id) === id);
  const name = player?.display_name || ui('common.player_number', { number: id });
  const winner = id === scores.winner;
  const label = id === String(snapshot.your_player_id) ? `${name} · ${ui('common.you')}` : name;
  const status = (winner ? ui('marriage.winner') + ' · ' : '') + ui(score.has_seen_maal ? 'marriage.seen' : 'marriage.unseen');
  const points = signed(score.net_points);
  return <View style={{ borderTopWidth: 1, borderColor: c.borderSubtle }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
      accessibilityLabel={`${label}, ${status}, ${ui('marriage.maal')} ${score.maal_points}, ${ui('marriage.points')} ${points}`}
      testID={`result-player-${id}`} onPress={() => setExpanded(open => !open)}
      style={[s.row, { minHeight: 70, paddingVertical: 9, backgroundColor: winner ? c.surfaceRaised : c.surface }]}>
      {winner && <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: c.warning }} />}
      <View>
        <PlayerAvatar uri={player?.avatar_url} size={compact ? 26 : 32} />
        {winner && compact && <Ionicons name="trophy" size={13} color={c.warning}
          style={{ position: 'absolute', right: -3, bottom: -4, backgroundColor: c.surfaceRaised, borderRadius: 7 }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          {winner && !compact && <Ionicons name="trophy-outline" size={15} color={c.warning} />}
          <Text numberOfLines={2} style={{ flexShrink: 1, fontFamily: fonts.medium, color: winner ? c.warning : c.text }}>{label}</Text>
        </View>
        <Text style={{ color: score.has_seen_maal ? c.textMuted : c.warning }}>{status}</Text>
      </View>
      <Text testID={`result-maal-${id}`} style={s.maal}>{score.maal_points}</Text>
      <Text testID={`result-points-${id}`} style={[s.points, { fontFamily: fonts.medium, fontSize: 17,
        color: score.net_points > 0 ? c.success : score.net_points < 0 ? c.danger : c.text }]}>{points}</Text>
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.textMuted} />
    </Pressable>
    {expanded && <Breakdown snapshot={snapshot} scores={scores} score={score} />}
  </View>;
}

function Breakdown({ snapshot, scores, score }: Props & { score: Score }) {
  const { colors: c } = useTheme();
  const payment = score.player_id === scores.winner
    ? ui('marriage.from_losers', { payments: scores.players.filter(p => p.player_id !== scores.winner)
        .map(p => Math.abs(p.winner_payment)).join(' + ') })
    : ui('marriage.paid_winner');
  const line = (label: string, amount: number, total = false) =>
    <View style={[s.row, total && { borderTopWidth: 1, borderColor: c.borderSubtle, paddingTop: 8 }]}>
      <Text style={{ flex: 1, color: total ? c.text : c.textMuted }}>{label}</Text>
      <Text style={{ fontFamily: fonts.medium }}>{signed(amount)}</Text>
    </View>;
  return <View testID={`result-breakdown-${score.player_id}`} style={{ paddingVertical: 12, gap: 8, backgroundColor: c.background }}>
    {line(`${ui('marriage.maal')} (${score.maal_points} × ${scores.players.length} − ${scores.total_maal})`, score.maal_net)}
    {line(payment, score.winner_payment)}
    {line(ui('marriage.final_points'), score.net_points, true)}
    <View style={{ paddingHorizontal: 10, gap: 6 }}>
      <Text style={{ color: c.accent, fontFamily: fonts.medium }}>{ui('marriage.maal_breakdown')}</Text>
      {!score.items.length && <Text>{ui(score.eligible ? 'marriage.no_scoring_cards' : 'marriage.maal_points_are_not_counted_because_maal_was_not_seen')}</Text>}
      {score.items.map((item, index) => <View key={index} style={{ gap: 6 }}>
        <Text>{ui('marriage.item_count_points_points', { item: uiLabel(item.label, 'marriage'), count: item.count, points: item.points })}</Text>
        {!!item.card_ids?.length && <MarriageMeldCards groups={[{ meld_type: 'set', card_ids: item.card_ids }]} hideLabels />}
        {item.label === 'Tunnela bonus' && <Text>{ui('marriage.additional_bonus', { count: item.count, rate: scores.rules.tunnela_bonus, points: item.points })}</Text>}
      </View>)}
      <FinalHand snapshot={snapshot} id={score.player_id} />
    </View>
  </View>;
}

function FinalHand({ snapshot, id }: { snapshot: RoomSnapshot; id: string }) {
  const { colors: c } = useTheme();
  const game = snapshot.marriage;
  const player = game?.public.players.find(p => p.player_id === id);
  // Other players' cards come only from the server's finished-round projection.
  const cards = game?.public.final_hands?.find(p => p.player_id === id)?.cards ??
    (game?.private?.player_id === id ? game.private.hand : undefined);
  const shown = player?.shown_melds ?? [];
  const shownIds = new Set(shown.flatMap(group => group.card_ids));
  const remaining = cards?.map(card => card.card_id).filter(cardId => !shownIds.has(cardId));
  const heading = { color: c.accent, fontFamily: fonts.medium, fontSize: 16 };
  return <View testID={`result-hand-${id}`} style={{ gap: 8, borderTopWidth: 1, borderColor: c.borderSubtle, paddingTop: 10 }}>
    <Text accessibilityRole="header" style={heading}>
      {ui('marriage.final_cards')}{player?.folded ? ` · ${ui('marriage.folded')}` : ''}
    </Text>
    {!!shown.length && <>
      <Text style={{ color: c.textMuted }}>{shownHeading(shown)}</Text>
      <MarriageMeldCards groups={shown} hideLabels />
    </>}
    {!cards && <Text>{ui('marriage.cards_unavailable')}</Text>}
    {!!remaining?.length && <>
      {!!shown.length && <Text style={{ color: c.textMuted }}>{ui('marriage.remaining_hand')}</Text>}
      <MarriageMeldCards groups={[{ meld_type: 'set', card_ids: remaining }]} hideLabels />
    </>}
  </View>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10 },
  maal: { minWidth: 37, textAlign: 'right', fontVariant: ['tabular-nums'] },
  points: { minWidth: 54, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
