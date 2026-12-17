import { canConfigureGameRules } from '../multiplayer/gameRulesConfig';
import {AppText as Text} from './AppText';
import { ui } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { radii, gameControlFinish, gameHeadingFinish, gamePanelFinish, fonts, useThemedStyles, type ThemeColors } from '../theme';
import { FormScrollView } from './FormInput';
import { RoomSheet } from './RoomSheet';
import { RuleProposalButton } from './RuleProposalButton';
import { FormFooter } from './FormFooter';
import { SettingsTabs, type RulesTab } from './SettingsTabs';
import { NumericInput } from './NumericInput';
import { visibleCallBreakRules, defaultCallBreakRules, formatCallBreakScore } from '../multiplayer/callbreakRules';
import { useEffect, useState } from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';
import type { RoomSnapshot } from '../screens/LiveGameTable';

export function GameDetails({ snapshot, busy, onSave, sidebar = false, menu = false, configOpen = false, onCloseConfig }: {
  configOpen?: boolean; onCloseConfig?: () => void; menu?: boolean; sidebar?: boolean; snapshot: RoomSnapshot; busy: boolean; onSave: (settings: NonNullable<RoomSnapshot['settings']>) => void;
}) {
  useUiLanguage();
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<'stats' | 'rules' | null>(null);
  const selectedTab = configOpen ? 'rules' : tab ?? (sidebar ? 'stats' : null);
  const [rulesTab, setRulesTab] = useState<RulesTab>('rules');
  useEffect(() => { if (configOpen) setRulesTab('rules'); }, [configOpen]);
  const [draft, setDraft] = useState(snapshot.settings);
  useEffect(() => setDraft(snapshot.settings), [JSON.stringify(snapshot.settings), snapshot.rule_proposal?.id, snapshot.rule_proposal?.status]);
  const editable = canConfigureGameRules(snapshot);
  const settings = editable ? draft || snapshot.settings : snapshot.settings;
  const matchRules = settings?.match_rules ?? defaultCallBreakRules(snapshot.capacity || 4);
  const scoreScale = snapshot.game?.score_scale ?? 10;
  const ruleAction = selectedTab === 'rules' && editable && settings ? <FormFooter>
    <RuleProposalButton busy={busy} onPress={() => onSave(settings)} />
  </FormFooter> : undefined;
  const details = <>
      {selectedTab === 'stats' ? <>
        <View style={styles.statsTable}>
          <View style={styles.statsRow}>
            <Text style={styles.cell}>{ui("callbreak.deal")}</Text>
            {(snapshot.players || []).map(player => <Text key={player.player_id} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} accessibilityLabel={`${player.display_name || ui("common.player_number", { "number": player.player_id })}${player.player_id === snapshot.your_player_id ? `, ${ui("common.you")}` : ""}`} style={[styles.playerCell, styles.columnHeading]}>
              {player.player_id === snapshot.your_player_id ? ui("common.you") : player.display_name || ui("common.player_number", { "number": player.player_id })}
            </Text>)}
          </View>
          {Array.from({ length: 5 }, (_, i) => {
            const active = snapshot.deal?.deal_number === i + 1 && !snapshot.game?.finished;
            const history = snapshot.deal_history?.find(d => d.deal_number === i + 1);
            return <View key={i} style={[styles.statsRow, active && styles.activeDeal]}>
              <Text style={[styles.cell, active && styles.activeBid]}>{ui("callbreak.deal")}{i + 1}{active ? ui("rooms.active") : ''}</Text>
              {(snapshot.players || []).map(player => {
                const score = snapshot.scoreboard?.find(p => p.player_id === player.player_id);
                const result = history?.players.find(p => p.player_id === player.player_id);
                const current = active ? snapshot.deal?.players.find(p => p.player_id === player.player_id) : undefined;
                const bid = current?.bid ?? result?.bid;
                const won = current?.tricks_won ?? result?.tricks_won;
                const points = score?.deal_scores_tenths[i];
                const missed = points != null && points < 0;
                return <View key={player.player_id} style={styles.playerCell}
                  accessibilityLabel={ui("common.game_stats_accessible", {player: player.display_name || ui("common.player_number", {number: player.player_id}), deal: i + 1, active: active ? ui("rooms.active") : "", bid: bid ?? ui("common.rule_pending"), won: won ?? 0, score: points != null ? ui("common.game_stats_score", {missed: missed ? ui("common.missed_bid") : "", score: points / scoreScale}) : ""})}>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.statValue, active && styles.activeBid]}>{ui("callbreak.bid_count", { "count": bid ?? '—' })}</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={styles.statValue}>{ui("common.won_count", { "count": won ?? '—' })}</Text>
                  <View style={[styles.result, missed && styles.missed]}><Text numberOfLines={1} adjustsFontSizeToFit style={[styles.statValue, { paddingHorizontal: 0 }, missed && styles.negative]}>{points == null ? '—' : `${points > 0 ? '+' : ''}${formatCallBreakScore(points, scoreScale)}`}</Text></View>
                </View>;
              })}
            </View>;
          })}
          <View style={styles.statsRow}>
            <Text style={styles.cell}>{ui("common.score")}</Text>
            {(snapshot.players || []).map(player => <Text key={player.player_id} testID={`callbreak-total-${player.player_id}`} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.playerCell, styles.columnHeading, styles.numericCell, (snapshot.scoreboard?.find(p => p.player_id === player.player_id)?.total_score_tenths ?? 0) < 0 && styles.negative]}>
              {formatCallBreakScore(snapshot.scoreboard?.find(p => p.player_id === player.player_id)?.total_score_tenths ?? 0, scoreScale)}
            </Text>)}
          </View>
          <View style={styles.statsRow}>
            <Text style={styles.cell}>{ui("callbreak.tricks")}</Text>
            {(snapshot.players || []).map(player => <Text key={player.player_id} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.playerCell, styles.columnHeading, styles.numericCell]}>
              {snapshot.player_stats?.find(p => p.player_id === player.player_id)?.total_tricks_won ?? 0}
            </Text>)}
          </View>
          <View style={styles.statsRow}>
            <Text style={styles.cell}>{ui('callbreak.bonus')}</Text>
            {(snapshot.players || []).map(player => <Text key={player.player_id} style={[styles.playerCell, styles.columnHeading, styles.numericCell]}>
              {snapshot.scoreboard?.find(p => p.player_id === player.player_id)?.bonus_tricks ?? 0}
            </Text>)}
          </View>
        </View>
      </> : <>
        <Text style={styles.text}>{ui(editable ? 'common.rules_config_editable' : 'common.rules_config_read_only')}</Text>
        {settings && <>
          {rulesTab === 'rules' && <>{visibleCallBreakRules(snapshot.public_play).map(group => <View key={group.toggle} style={{ gap: 8 }}>
            <View style={styles.row}>
              <Switch accessibilityLabel={group.toggle === 'instant_win_enabled' ? ui('callbreak.instant_toggle', { count: matchRules.instant_win_bid }) : ui(`callbreak.${group.toggle}`)} disabled={!editable || busy}
                value={matchRules[group.toggle]} onValueChange={value => setDraft({ ...settings, match_rules: { ...matchRules, [group.toggle]: value, ...(group.toggle === 'perfect_bid_enabled' ? { perfect_bid: 1 } : {}) } })} />
              <Text style={styles.text}>{group.toggle === 'instant_win_enabled' ? ui('callbreak.instant_toggle', { count: matchRules.instant_win_bid }) : ui(`callbreak.${group.toggle}`)}</Text>
            </View>
            {matchRules[group.toggle] && group.toggle !== 'perfect_bid_enabled' && group.values.filter(key => key !== 'winner_multiplier' && key !== 'negative_multiplier').map(key => <View key={key} style={styles.row}>
              <Text style={styles.text}>{ui(`callbreak.${key}`)}</Text>
              <NumericInput accessibilityLabel={ui(`callbreak.${key}`)} editable={!!editable && !busy} keyboardType={key === 'negative_threshold' ? 'numbers-and-punctuation' : 'number-pad'}
                value={String(matchRules[key])} maxLength={5} onChangeText={text => {
                  if ((key === 'negative_threshold' ? /^-?\d*$/ : /^\d*$/).test(text))
                    setDraft({ ...settings, match_rules: { ...matchRules, [key]: key === 'negative_threshold' ? -Math.abs(Number(text === '-' ? '0' : text)) : Number(text) } });
                }} style={styles.input} />
            </View>)}
          </View>)}
          <View style={styles.row}>
            <Switch accessibilityLabel={ui('callbreak.no_spade_no_game')} disabled={!editable || busy} value={settings.no_spades_enabled} onValueChange={value => setDraft({ ...settings, no_spades_enabled: value })} />
            <Text style={styles.text}>{ui('callbreak.no_spade_no_game')}</Text>
          </View>
          <Text style={styles.text}>{ui('callbreak.minimum_face_card')}</Text>
          <View accessibilityRole="radiogroup" style={[styles.row, { flexWrap: 'wrap' }]}>
            {(['ANY', 'JACK', 'QUEEN'] as const).map(value => <Pressable key={value} accessibilityRole="radio" aria-checked={(settings.minimum_face_card ?? (settings.weak_hand_enabled ? 'QUEEN' : 'ANY')) === value} accessibilityLabel={ui(`callbreak.minimum_${value}`)} accessibilityState={{ checked: (settings.minimum_face_card ?? (settings.weak_hand_enabled ? 'QUEEN' : 'ANY')) === value, disabled: !editable || busy }} disabled={!editable || busy}
              onPress={() => setDraft({ ...settings, minimum_face_card: value, weak_hand_enabled: value !== 'ANY' })} style={[styles.button, (settings.minimum_face_card ?? (settings.weak_hand_enabled ? 'QUEEN' : 'ANY')) === value && styles.selectedTab]}><Text style={styles.label}>{ui(`callbreak.minimum_${value}`)}</Text></Pressable>)}
          </View>
          </>}
          {!snapshot.public_play && rulesTab === 'bets' && <>
          <Text style={[styles.title, menu && { fontSize: 16 }]}>{ui("ledger.placement_bets_paid_to_first_place")}</Text>
          {editable ? settings.payments.slice(0, (snapshot.capacity || 4) - 1).map((amount, i) => <View key={i} style={styles.row}>
            <Text style={styles.text}>{ui("ledger.player_pays_first", { "player": ['2nd', '3rd', '4th', '5th'][i] })}</Text>
            <NumericInput accessibilityLabel={ui("ledger.place_place_payment", { "place": i + 2 })} editable={!!editable && !busy} keyboardType="number-pad" value={String(amount)} maxLength={7}
              onChangeText={text => { if (/^\d*$/.test(text)) setDraft({ ...settings, payments: settings.payments.map((v, index) => index === i ? Math.min(1000000, Number(text)) : v) }); }} style={styles.input} />
          </View>) : settings.payments.slice(0, (snapshot.capacity || 4) - 1).map((amount, i) =>
            <Text key={i} style={styles.text}>{ui("common.player_place_1st_amount_units", { "player": ['2nd', '3rd', '4th', '5th'][i], "amount": amount })}</Text>)}
          {(['winner_multiplier', 'negative_multiplier'] as const).map(key => {
            const enabled = key === 'winner_multiplier' ? matchRules.double_win_enabled : matchRules.negative_payment_enabled;
            return enabled && <View key={key} style={styles.row}><Text style={styles.text}>{ui(`callbreak.${key}`)}</Text>
              <NumericInput accessibilityLabel={ui(`callbreak.${key}`)} editable={editable && !busy} keyboardType="number-pad" value={String(matchRules[key])}
                onChangeText={text => { if (/^\d*$/.test(text)) setDraft({...settings, match_rules:{...matchRules,[key]:Number(text)}}); }} style={styles.input}/></View>;
          })}</>}
        </>}
      </>}
  </>;
  if (onCloseConfig && !configOpen) return null;
  const configTabs = !snapshot.public_play && <SettingsTabs selected={rulesTab} onSelect={setRulesTab} tabs={[{id:'rules',label:ui('common.custom_rules')},{id:'bets',label:ui('common.bet_values')}]} />;
  if (configOpen) return <RoomSheet testID="callbreak-rules-config" visible title={ui('common.game_rules_config')} closeLabel={ui('common.close_game_rules_config')}
    onClose={() => onCloseConfig?.()} scrollable={false} footer={ruleAction}>
    {configTabs}<FormScrollView keyboardShouldPersistTaps="handled" style={{flex:1,minHeight:0}} contentContainerStyle={{padding:20,gap:12}}>{details}</FormScrollView>
  </RoomSheet>;
  return <View testID={sidebar ? "game-details-sidebar" : "game-details-inline"} style={[styles.panel, sidebar && styles.sidebar, menu && styles.menu]}>
    <View style={[styles.row, menu && { flexDirection: 'column', alignItems: 'stretch', gap: 0 }]} accessibilityRole={sidebar ? 'tablist' : undefined}>{(menu ? ['rules'] as const : ["stats", "rules"] as const).map(value => <Pressable key={value} accessibilityRole={sidebar ? 'tab' : 'button'}
      accessibilityLabel={value === 'stats' ? ui("common.stats") : ui("common.game_rules_config")} aria-selected={sidebar ? selectedTab === value : undefined}
      accessibilityState={sidebar ? { selected: selectedTab === value } : { expanded: selectedTab === value }} onPress={() => { setDraft(snapshot.settings); setTab(!sidebar && tab === value ? null : value); }} style={[styles.button, sidebar && selectedTab === value && styles.selectedTab, menu && { paddingHorizontal: 0, minHeight: 46 }]}>
      <Text style={[styles.label, menu && styles.menuLabel]}>{value === 'stats' ? ui("common.stats") : ui("common.game_rules_config")}{sidebar ? '' : selectedTab === value ? ' -' : ' +'}</Text>
    </Pressable>)}</View>
    {selectedTab && (menu && selectedTab === 'rules'
      ? <RoomSheet testID="callbreak-rules-config" visible title={ui("common.game_rules_config")} closeLabel={ui("common.close_game_rules_config")} onClose={() => setTab(null)} scrollable={false} footer={ruleAction}>{configTabs}<FormScrollView style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:20,gap:12}}>{details}</FormScrollView></RoomSheet>
      : <><FormScrollView keyboardShouldPersistTaps="handled" style={sidebar ? styles.sidebarDetails : styles.details} nestedScrollEnabled contentContainerStyle={{ gap: 12, paddingVertical: 12 }}>{selectedTab === 'rules' && configTabs}{details}</FormScrollView>{ruleAction}</>)}

  </View>;
}
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  menu: { paddingHorizontal: 0, borderBottomWidth: 0 }, menuLabel: { color: colors.text, fontSize: 14 },
  sidebar: { flex: 1, minHeight: 0, borderBottomWidth: 0, paddingHorizontal: 12 },
  sidebarDetails: { flex: 1, minHeight: 0 },
  selectedTab: { backgroundColor: colors.surfaceSelected, borderBottomWidth: 2, borderColor: colors.accent },
  panel: { ...gamePanelFinish(colors), paddingHorizontal: 16, borderBottomWidth: 1, borderColor: colors.border }, row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { ...gameControlFinish(colors), minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }, label: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent },
  details: { maxHeight: 320 }, title: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 23, color: colors.text }, text: { fontFamily: fonts.body, color: colors.textMuted, fontSize: 12, lineHeight: 21, flexShrink: 1 },
  statsTable: { width: '100%', borderWidth: 1, borderColor: colors.border, borderRadius: radii.medium, overflow: 'hidden' },
  statsRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: colors.surfaceSelected },
  playerCell: { flex: 1, minWidth: 0, paddingHorizontal: 2, paddingVertical: 8, alignItems: 'stretch', justifyContent: 'center', gap: 2 },
  numericCell: { textAlign: 'right', paddingRight: 6, fontVariant: ['tabular-nums'] },
  statValue: { fontFamily: fonts.body, color: colors.textMuted, fontSize: 11, lineHeight: 20, textAlign: 'right', fontVariant: ['tabular-nums'], maxWidth: '100%', paddingHorizontal: 4 },
  columnHeading: { fontFamily: fonts.medium, color: colors.text, fontSize: 12, textAlign: 'center', fontVariant: ['tabular-nums'] }, activeDeal: { backgroundColor: colors.surface, borderRadius: radii.medium }, activeBid: { color: colors.accent, fontFamily: fonts.medium },
  result: { alignSelf: 'stretch', maxWidth: '100%', paddingHorizontal: 3, borderWidth: 1, borderColor: 'transparent', borderRadius: radii.large }, missed: { borderColor: colors.danger, backgroundColor: colors.dangerSurface }, negative: { color: colors.danger },
  cell: { width: 52, flexShrink: 0, color: colors.text, fontFamily: fonts.medium, fontSize: 11, lineHeight: 20, paddingVertical: 8, paddingLeft: 6 }, input: { width: 100, minHeight: 44, padding: 10, color: colors.text, borderWidth: 1, borderColor: colors.textMuted, borderRadius: radii.medium },
});
