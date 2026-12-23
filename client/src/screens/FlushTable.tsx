import { useHandDrawer } from '../multiplayer/handDrawer';
import {FlushPlayerStats} from '../components/FlushPlayerStats';
import {flushPlayerNet} from '../multiplayer/flushTable';
import {gameControlStyle,gameControlText} from '../gameControls';
import {CutDeckActions} from '../components/CutDeckActions';
import {useLiveEffects} from '../multiplayer/LivePresentationContext';
import {gameRequestFeedback} from '../multiplayer/gameRequestFeedback';
import { FittedGameTable } from '../components/FittedGameTable';
import { flushDoubleLimit, flushPlayerName } from '../multiplayer/flush';
import {ActivityLine} from '../components/ActivityLine';
import { WaitingHandArea } from '../components/WaitingHandArea';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { HandAreaOutline } from '../components/HandAreaOutline';
import { FormScrollView } from '../components/FormInput';
import {AppText as Text} from '../components/AppText';
import { gameAttention } from '../notifications/gameAttention';
import { GameModal as Modal } from '../components/GameModal';
import { ui, uiLabel } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { HandAreaBar } from '../components/HandAreaBar';
import { showTableHeaderShare } from '../multiplayer/tableHeaderSharing';
import { FloatingTableAction } from '../components/FloatingTableAction';
import { RoundResultsTable } from '../components/RoundResultsTable';
import { RoomSheet } from '../components/RoomSheet';
import { RuleProposalButton } from '../components/RuleProposalButton';
import { FormFooter } from '../components/FormFooter';
import { NumericInput } from '../components/NumericInput';
import { GameMenuMetadata } from '../components/GameMenu';
import { useSocialHandAnchor, useTableSocial } from '../components/TableSocial';
import { EndedTableNotice } from '../components/EndedTableNotice';
import { FlushMenu } from '../components/FlushMenu';
import { GameTableHeader } from '../components/GameTableHeader';
import { flushDecision } from '../multiplayer/flushDecision';
import { flushCardId, flushReview, type FlushReview } from '../multiplayer/flushReview';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions} from 'react-native';
import { visualStates, radii, fonts, useTheme, useThemedStyles, type ThemeColors } from '../theme';
import type { RoomSnapshot } from './LiveGameTable';
import { GameStats, useGameStats } from '../components/GameStats';
import { FlushFoldNotice } from '../components/FlushFoldNotice';
import { FlushLockButton } from '../components/FlushLockButton';
import { FlushArena } from '../components/FlushArena';
import { FlushCards } from '../components/FlushCards';
import { FlushBetTable } from '../components/FlushBetTable';
import { PokeComposer } from '../components/PokeComposer';
import type { PlayerPhrase } from '../multiplayer/pokes';
import { GameRules } from '../components/GameRules';
import { canConfigureGameRules } from '../multiplayer/gameRulesConfig';
import { SettingsTabs, type RulesTab } from '../components/SettingsTabs';
import type { FlushRules } from '../multiplayer/flush';

const labels = {
  allow_side_show: 'Allow side-show', minimum_bet_rounds_before_side_show: 'Minimum betting rounds before side-show',
  allow_multiplayer_blind_show: 'Allow blind show with more than two players',
  minimum_rounds_before_multiplayer_blind_show: 'Minimum betting rounds before blind show',
  initial_blind_bet: 'Minimum bet', blind_to_seen_bet_multiplier: 'Blind-to-seen bet multiplier',
  allow_raise: 'Allow raise', max_raise: 'Max doubles per hand (1–5)',
  trial_bonus: 'Trial bonus (Salami)', ace_trial_bonus: 'Ace trial (Salami)',
} as const;

export function FlushTable({ onResultClose, snapshot, busy, error: requestError, connectionReady, onSave, onStart, onLock, onAction, onBack, onNewGame, endControl, lobbyControl, social, onFormationBlocked, tableControl }: {
  onResultClose?: () => void;
  connectionReady: boolean;
  tableControl?: ReactNode;
  onLock: () => void;
  onFormationBlocked?: (blocked: boolean) => void;
  social: { connected: boolean; phrases: PlayerPhrase[]; save: (text: string) => Promise<void>; send: (text: string) => Promise<void> };
  snapshot: RoomSnapshot; busy: boolean; error: string; endControl?: ReactNode; lobbyControl?: ReactNode;
  onSave: (payload: { rules: FlushRules; rules_revision: number }) => void;
  onStart: (revision: number) => void; onAction: (command: string, payload?: object) => void;
  onBack: () => void; onNewGame: () => void;
}) {
  useUiLanguage();
  const liveEffects=useLiveEffects();
  const {error, active: requestActive} = gameRequestFeedback(requestError, busy, connectionReady && social.connected, snapshot.status === 'ended', snapshot);
  const { colors } = useTheme();
  const s = useThemedStyles(styles);
  const ended = snapshot.status === 'ended';
  const endedNotice = <EndedTableNotice onBack={onBack} onNewGame={onNewGame} />;
  const width = useWindowDimensions().width;
  const mobile = width < 900;
  const act = onAction;
  const settings = snapshot.flush_settings!;
  const [foldFrom,setFoldFrom]=useState<'table'|'show'|null>(null);
  const [cardsShown, setCardsShown] = useState(false);
  const stats = useGameStats(snapshot.match_id, snapshot.your_player_id);
  const { open: handOpen, toggle: toggleHand } = useHandDrawer(true, stats);
  const [rulesExplanationOpen, setRulesExplanationOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesTab, setRulesTab] = useState<RulesTab>('rules');
  const [betsOpen, setBetsOpen] = useState(false);
  const socialAnchor = useSocialHandAnchor();
  const chatOpen = useTableSocial()?.overlayOpen ?? false;
  const [pokeOpen, setPokeOpen] = useState(false);
  const [arenaHeight, setArenaHeight] = useState(280);
  const [collapsedHandHeight, setCollapsedHandHeight] = useState(92);
  const [draft, setDraft] = useState<Record<string, string | number | boolean | null>>({ ...settings.rules });
  const [baseRevision, setBaseRevision] = useState(settings.rules_revision);
  const [savedDraft,setSavedDraft]=useState({...settings.rules});
  const dirty = Object.entries(draft).some(([key,value])=>String(value)!==String(savedDraft[key as keyof FlushRules]));
  const [localError, setLocalError] = useState('');
  const stale = baseRevision !== settings.rules_revision;
  const configurationAvailable = canConfigureGameRules(snapshot);
  useEffect(() => { onFormationBlocked?.(configurationAvailable && (dirty || stale)); }, [configurationAvailable, dirty, stale, onFormationBlocked]);
  useEffect(() => () => onFormationBlocked?.(false), [onFormationBlocked]);
  function reload() { setSavedDraft({...settings.rules}); setDraft({ ...settings.rules }); setBaseRevision(settings.rules_revision); setLocalError(''); }
  useEffect(() => {
    const saved = { ...settings.rules };
    if (!dirty || Object.entries(saved).every(([key, value]) => String(draft[key]) === String(value))) reload();
  }, [settings.rules_revision]);
  const editable = canConfigureGameRules(snapshot) && !busy;
  useEffect(() => { if (snapshot.rule_proposal) reload(); }, [snapshot.rule_proposal?.id, snapshot.rule_proposal?.status]);
  const shownRules = canConfigureGameRules(snapshot) ? draft : { ...settings.rules };
  function edit(key: string, value: string | boolean) { setDraft(v => ({ ...v, [key]: value })); setLocalError(''); }
  function save() {
    const values: Record<string, string | number | boolean | null> = { ...draft };
    values.allow_raise = true;
    values.max_raise = flushDoubleLimit(values.max_raise);
    values.boot_amount = Number(values.initial_blind_bet);
    for (const key of Object.keys(settings.rules).filter(k => typeof settings.rules[k as keyof FlushRules] === 'number' || k === 'ace_trial_bonus' && values[k] !== null)) {
      if (!/^\d+$/.test(String(values[key])) || !Number.isSafeInteger(Number(values[key]))) { setLocalError(ui("feedback.enter_whole_nonnegative_point_amounts_and_counts")); return; }
      values[key] = Number(values[key]);
    }
    onSave({ rules: values as FlushRules, rules_revision: baseRevision });
    // Keep drafts on rejection. A successful save publishes a new rules revision.
  }
  const pub = snapshot.flush?.public, mine = snapshot.flush?.private;
  const activeGame = snapshot.status === 'playing' && !!pub && pub.status !== 'finished';
  const locking = snapshot.table?.phase === 'OPEN';
  const starting = snapshot.table?.phase === 'LOCKED';
  const formationDisabled = busy || dirty || stale
    || !snapshot.table?.current_user.can_start;
  const centerLabel = snapshot.flush?.public.status === "finished" ? ui("rooms.play_again") : ui("rooms.start_game");
  const formation = snapshot.status !== 'ended' && (locking || starting);
  const centerControl = formation ? <View pointerEvents="box-none" style={{ backgroundColor: 'transparent', borderRadius: radii.large, padding: 12, gap: 8, alignItems: 'center', maxWidth: 220 }}>
    <Text pointerEvents="none" style={{ color: colors.text, fontFamily: fonts.medium, fontSize: 15, textAlign: 'center' }}>{starting ? ui("rooms.players_locked") : ui("rooms.waiting_for_players")}</Text>
    <Text pointerEvents="none" style={{ color: colors.textMuted, fontSize: 12 }}>{ui("rooms.seated_of_capacity_seated", { "seated": snapshot.players?.length || 0, "capacity": snapshot.table?.max_players || snapshot.capacity })}</Text>
    {snapshot.is_creator ? <FloatingTableAction testID="flush-center-start" label={centerLabel} loading={snapshot.starting}
      disabled={formationDisabled} onPress={() => onStart(baseRevision)} /> : <Text pointerEvents="none" style={{ color: colors.textMuted, textAlign: 'center', fontSize: 12 }}>{ui("rooms.waiting_for_creator_to_start", { player: snapshot.players?.[0]?.display_name || ui("rooms.host") })}</Text>}
    {(snapshot.players?.length || 0) < (snapshot.table?.min_players || 2) && <Text pointerEvents="none" style={{ color: colors.textMuted, textAlign: 'center', fontSize: 11 }}>{ui("rooms.waiting_for_more_players", { "count": (snapshot.table?.min_players || 2) - (snapshot.players?.length || 0) })}</Text>}
    {formationDisabled && (snapshot.players?.length || 0) >= (snapshot.table?.min_players || 2) && <Text pointerEvents="none" style={{ color: colors.textMuted, textAlign: 'center', fontSize: 11 }}>{dirty || stale ? ui("common.save_or_reload_rule_changes_first") : snapshot.rule_proposal?.status === 'PENDING' ? ui("rooms.waiting_for_rule_approval") : ui("rooms.waiting_for_eligible_players")}</Text>}
  </View> : null;
  const observed = useRef<{match?: string; firstRound: number} | null>(null);
  const [review, setReview] = useState<FlushReview>();
  const [dismissed, setDismissed] = useState<string>();
  const [roundResultTab,setRoundResultTab] = useState<'hands'|'results'>('hands');
  useLayoutEffect(() => {
    const view = snapshot.flush;
    if (!view) return;
    const changed = !observed.current || observed.current.match !== snapshot.match_id;
    if (changed) observed.current = { match: snapshot.match_id, firstRound: view.public.round_number };
    const firstRound = observed.current!.firstRound;
    setReview(previous => flushReview(view, firstRound, changed ? undefined : previous));
  }, [snapshot.match_id, pub?.round_number, !!pub?.settlement]);
  const pending = !ended && !pub?.settlement && pub?.pending_show;
  const finalStage = pending ? 'pending' : review ? 'result' : null;
  const showKey = `${snapshot.match_id}:${pending ? pub?.round_number : review?.round}:${finalStage}`;
  const finalShowOpen = !!finalStage && dismissed !== showKey;
  const netChanges = pub?.round_results.find(row => row.round_number === review?.round)?.net_changes;
  function setFinalShowOpen(open: boolean) {
    setDismissed(open ? undefined : showKey);
  }
  function closeFinalShow() {
    setFinalShowOpen(false);
    if (finalStage === 'result') onResultClose?.();
  }
  useLayoutEffect(() => { if(finalShowOpen)setRoundResultTab('hands'); }, [finalShowOpen, showKey]);
  const comparison = mine?.side_show;
  const preparing = pub?.status === 'awaiting_deal' || pub?.status === 'awaiting_cut';
  const decision = flushDecision(snapshot.flush, snapshot.status === 'playing');
  const myTurn = !!decision && decision.actor === String(snapshot.your_player_id);
  const ownPlayer = pub?.players.find(p => p.player_id === String(snapshot.your_player_id));
  const visibility = ownPlayer?.visibility === 'seen' ? ui("flush.seen") : ui("flush.blind");
  useEffect(() => { setCardsShown(ownPlayer?.visibility === 'seen' && mine?.cards.length === 3); }, [snapshot.match_id, pub?.round_number, ownPlayer?.visibility, mine?.cards.join('|')]);
  const doubleBet = (mine?.actions.required_bet ?? 0) * 2;
  const canDouble = Number.isSafeInteger(doubleBet) && doubleBet > 0 && !!settings.rules.allow_raise && (mine?.actions.raises_remaining ?? settings.rules.max_raise ?? 1) > 0 && doubleBet <= (mine?.actions.maximum_bet ?? doubleBet);
  const ackKey = `bhidne.flush-side-show:${snapshot.match_id}:${snapshot.your_player_id}`;
  const [acknowledged, setAcknowledged] = useState(() => { try { return Number(globalThis.sessionStorage?.getItem(ackKey) || 0); } catch { return 0; } });
  const [flippedAll, setFlippedAll] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const comparisonOpen = !finalShowOpen && !stats.open && !ended && !!comparison && comparison.revision > acknowledged;
  useEffect(() => { setFlippedAll(false); setResultOpen(false); }, [comparison?.revision]);
  useEffect(() => { if (!flippedAll) return; const timer = setTimeout(() => setResultOpen(true), 400); return () => clearTimeout(timer); }, [flippedAll]);
  function acknowledge() {
    if (!comparison) return;
    setAcknowledged(comparison.revision); setResultOpen(false);
    try { globalThis.sessionStorage?.setItem(ackKey, String(comparison.revision)); } catch { /* Local fallback. */ }
  }

  const name = (id: string) => flushPlayerName(id, snapshot.flush?.participants, snapshot.players || []) || ui("common.player_number", { "number": id });
  const can = (kind: string) => !busy && snapshot.status === 'playing' && !!mine?.actions.kinds.includes(kind);
  const button = (label: string, action: () => void, disabled = false, primary = false, danger = false, caption = label) => {
    return <Pressable accessibilityRole="button" accessibilityLabel={label}
      disabled={disabled} accessibilityState={{ disabled }} onPress={action} style={({ pressed }) => [s.button,gameControlStyle(colors,danger?'destructive':primary?'primary':'secondary',pressed,disabled)]}>
      <Text style={[s.buttonText,{color:gameControlText(danger?'destructive':primary?'primary':'secondary',disabled)}]}>{caption}</Text>
    </Pressable>;
  };
  const preparationControl = activeGame && preparing && myTurn ? <View testID="flush-center-preparation" style={{ gap: 8, alignItems: 'center' }}>
    {mine?.actions.kinds.includes('deal_cards') && <FloatingTableAction label={ui("callbreak.deal_cards")} onPress={() => act('DEAL_CARDS')} disabled={!can('deal_cards')} />}
    {mine?.actions.kinds.includes('cut_deck') && mine.actions.kinds.includes('skip_cut') && <CutDeckActions key={`${snapshot.match_id}:${pub?.round_number}`} disabled={!can('cut_deck') || !connectionReady} onCut={() => act('CUT_DECK', {position:26})} onSkip={() => act('SKIP_CUT')}/>}
  </View> : null;
  const rulesContent = <>
      <Text style={s.text}>{ui(canConfigureGameRules(snapshot) ? 'common.rules_config_editable' : 'common.rules_config_read_only')}</Text>
      {stale && dirty && !settings.locked && <Text accessibilityRole="alert" style={s.error}>{ui("common.saved_rules_changed_reload_before_editing_or_starting")}</Text>}
      {rulesTab === 'bets' && <Text style={s.title}>{ui('common.bet_value')}</Text>}
      {(rulesTab === 'rules' ? [
        'allow_side_show', ...(shownRules.allow_side_show ? ['minimum_bet_rounds_before_side_show'] : []),
        'allow_multiplayer_blind_show', ...((shownRules.allow_multiplayer_blind_show ?? true) ? ['minimum_rounds_before_multiplayer_blind_show'] : []),
      ] : ['initial_blind_bet','blind_to_seen_bet_multiplier','max_raise','trial_bonus','ace_trial_bonus']).map(rawKey => {
        const key = rawKey as keyof typeof labels;
        const value = shownRules[key] ?? (key === 'allow_raise' ? false : key === 'max_raise' ? 1 : key === 'allow_multiplayer_blind_show' ? true
          : key === 'minimum_rounds_before_multiplayer_blind_show' ? 3 : key === 'ace_trial_bonus' ? shownRules.initial_blind_bet : 0);
        const label = key==='max_raise'?ui('flush.max_raise'):uiLabel(labels[key], 'flush');
        return <View key={key} style={s.field}><Text style={s.text}>{label}</Text>
          {typeof value === 'boolean' ? button(ui('common.label_yes_no', { label, value: ui(value ? 'common.yes' : 'common.no') }), () => edit(key, !value), !editable)
            : <NumericInput accessibilityLabel={label} value={String(value)} editable={editable} keyboardType="number-pad" onChangeText={v => edit(key, v)} onBlur={key === 'max_raise' ? () => { const normalized = flushDoubleLimit(value); if (String(value) !== String(normalized)) edit(key, String(normalized)); } : undefined} style={s.input} />}
        </View>;
      })}

      <Text style={s.text}>{settings.locked ? ui("rooms.new_rules_can_be_chosen_for_the_next_game") : dirty ? ui("common.propose_these_changes_for_approval_before_starting") : ui("rooms.rules_rejection_help")}</Text>
      {(settings.locked || !snapshot.is_creator) && !!(localError || error) && <Text activity accessibilityRole="alert" style={s.error}>{uiLabel(localError || error, 'feedback')}</Text>}
  </>;
  const available = (kind: string) => snapshot.status === 'playing' && !!mine?.actions.kinds.includes(kind);
  const sideNotice=snapshot.flush?.side_show_events?.at(-1);
  const sideMessage=sideNotice&&['SIDE_SHOW_REQUESTED','SIDE_SHOW_ACCEPTED','SIDE_SHOW_DECLINED'].includes(sideNotice.kind)
    ? ui(sideNotice.kind==='SIDE_SHOW_REQUESTED'?'flush.side_show_requested_notice':sideNotice.kind==='SIDE_SHOW_ACCEPTED'?'flush.side_show_accepted_notice':'flush.side_show_declined_notice',{requester:name(sideNotice.player_id),player:name(sideNotice.target_player_id)}) : null;
  const turnText = ended ? ui("rooms.table_ended") : pub?.settlement ? ui("flush.round_complete") : decision ? myTurn
    ? pub?.pending_side_show ? pub.pending_side_show.accepted ? ui("flush.reveal_side_show_prompt") : ui("flush.accept_or_decline_player_s_side_show", { "player": name(pub.pending_side_show.requester_id) })
      : pub?.pending_show ? ui("flush.reveal_or_fold")
      : preparing ? `${pub?.status === 'awaiting_deal' ? ui("callbreak.deal_cards") : ui("callbreak.cut_or_skip")}`
      : `${[['bet', 'Bet'], ['show', 'Show'], ['side_show', 'Side-show'], ['fold', 'Fold']].filter(([kind]) => available(kind)).map(([, label]) => uiLabel(label, 'flush')).join(' / ') || ui("common.choose_an_action")}`
    : `${ownPlayer?.status === 'folded' ? `${ui("flush.folded")} · ` : ''}${ui("rooms.waiting")}`
    : ui("rooms.seated_capacity_seated", {seated: snapshot.players?.length || 0, capacity: snapshot.capacity});
  const handCue = gameAttention(snapshot);
  return <View style={[s.page, mobile && { padding: 8, gap: 4 }]} testID="flush-table">
    <ThemeBackdrop />
    <GameTableHeader practice={snapshot.practice} showShare={showTableHeaderShare(snapshot)} tableName={snapshot.table_name} title={ui("rooms.flush")} compact path={snapshot.path} game="flush" roomId={snapshot.room_id} matchId={snapshot.match_id} onBack={onBack} mobileTestIds drawerMetadata={<GameMenuMetadata snapshot={snapshot} />}>
      {closeMenu => <FlushMenu snapshot={snapshot} close={closeMenu} rules={() => setRulesExplanationOpen(true)} rulesConfig={() => {setRulesTab('rules');setRulesOpen(true);}} history={() => setBetsOpen(true)}
        poke={() => setPokeOpen(true)} canPoke={social.connected} back={onBack} tableControl={tableControl} leaveControl={lobbyControl} endControl={endControl} />}
    </GameTableHeader>
    <ActivityLine active={requestActive || !liveEffects.ready} />
    <View style={s.mainColumn} testID="flush-main-column">
      <View style={{ flex: 1, minHeight: 0, paddingBottom: snapshot.your_player_id && !ended ? collapsedHandHeight + 12 : 0 }}>
      <GameStats snapshot={snapshot} open={stats.open} onOpen={stats.show} onClose={stats.close}>
      <FittedGameTable testID="flush-play-viewport" onSize={(_,height)=>setArenaHeight(Math.max(1,height))}>
        <FlushArena key={`${snapshot.match_id}:${pub?.round_number || 0}`} snapshot={snapshot}
          centerControl={ended ? endedNotice : centerControl || preparationControl || (!snapshot.table && snapshot.status === 'waiting'
            ? snapshot.is_creator ? <FlushLockButton loading={snapshot.starting} onPress={() => onStart(baseRevision)} disabled={busy || !snapshot.ready || dirty || stale} />
              : <Text style={s.text}>{ui("flush.waiting_for_the_creator_to_lock_the_table")}</Text> : undefined)}
          height={arenaHeight} />
      </FittedGameTable>
      {sideMessage&&<Text testID="flush-side-show-notice" accessibilityLiveRegion="polite" style={{color:colors.accent,textAlign:'center'}}>{sideMessage}</Text>}
      {pub && <View pointerEvents="none" style={s.notice}><FlushFoldNotice key={`folds:${snapshot.match_id}`} snapshot={snapshot} /></View>}
      </GameStats>
      </View>
      <View ref={socialAnchor.ref} onLayout={event => { socialAnchor.onLayout(); }} style={[s.handDock, !!mine && !handOpen && {paddingTop:15,paddingBottom:15,gap:0}, !!snapshot.your_player_id && !ended && s.handOverlay]} testID="flush-hand-dock">
        {!mine && !ended && !!snapshot.your_player_id && <WaitingHandArea />}
        {!!mine && <View style={{alignSelf:'stretch',flexShrink:0}} onLayout={event => setCollapsedHandHeight(event.nativeEvent.layout.height + (handOpen ? 12 : 30))}>
          <HandAreaBar idleLabel={!myTurn && !ended && !pub?.settlement && pub?.current_player_id ? ui("common.player_s_turn", {player:name(pub.current_player_id)}) : undefined} compactLabel={handCue?.detail === "common.attention_bet" ? ui("common.attention_turn") : undefined} cue={handCue} open={handOpen} onToggle={toggleHand} attention={myTurn && connectionReady && !ended}
            instruction={ui("common.your_turn_action", { "action": turnText })}/>
        </View>}
        <ScrollView testID="flush-hand-content" nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{display:!snapshot.your_player_id || !!mine && handOpen?'flex':'none',minHeight:0,flexShrink:1,alignSelf:'stretch'}} contentContainerStyle={{alignItems:'center',gap:6}} accessibilityElementsHidden={!!mine&&!handOpen} importantForAccessibility={mine&&!handOpen?'no-hide-descendants':'auto'}>
        {!ended && mine && !preparing && !pub?.settlement && <View testID="flush-hand-visibility" style={s.handVisibility}>{ownPlayer&&<FlushPlayerStats detailed id="hand" net={flushPlayerNet(pub?.round_results||[],ownPlayer.player_id,ownPlayer.total_contribution,false)} bet={ownPlayer.total_contribution}/>}<Text style={s.handVisibilityText}>{visibility}</Text></View>}
        {!ended && mine && !preparing && !pub?.settlement && <View style={s.cards} testID="flush-own-cards">
          <View style={s.scaledCards}><FlushCards tapToToggle shown={cardsShown} onShownChange={setCardsShown} key={pub?.round_number} cards={mine.cards} /></View>
        </View>}
        <Text style={s.status}>{turnText}</Text>
        {!!(localError || error) && <Text activity accessibilityRole="alert" style={s.error}>{uiLabel(localError || error, 'feedback')}</Text>}
        <View style={s.actions} testID="flush-actions">
          {(pub?.pending_show || pub?.settlement) && button(finalStage === 'pending' ? ui("flush.view_final_show") : ui("flush.view_round_result"), () => setFinalShowOpen(true))}
          {!comparisonOpen && <>
            {available("bet") && <>
              {button(ui("flush.bet_minimum_points_points", { "points": mine!.actions.required_bet }), () => act('BET', { amount: mine!.actions.required_bet }), !can("bet"), true, false,
                ui('flush.bet_short', { kind: ui(ownPlayer?.visibility === 'seen' ? 'flush.bet' : 'flush.blind'), points: mine!.actions.required_bet }))}
              {canDouble && button(ui("flush.bet_double_points_points", { "points": doubleBet }), () => act('BET', { amount: doubleBet }), !canDouble || !can("bet"), false, false,
                ui('flush.bet_short', { kind: ui('flush.double'), points: doubleBet }))}
            </>}
            {!ended && !pub?.settlement && available('see_cards') && button(ui("flush.see_cards"), () => act('SEE_CARDS'), !can('see_cards'))}
            {!ended && !pub?.settlement && ownPlayer?.visibility === 'seen' && mine?.cards.length === 3 && button(ui(cardsShown ? 'common.hide_cards' : 'flush.see_cards'), () => setCardsShown(value => !value))}
            {available("show") && button(ui("flush.show_points_points", { "points": mine!.actions.show_cost }), () => act('SHOW'), !can("show"), true)}
            {available('request_side_show') && button(ui("flush.request_side_show_button"), () => act('REQUEST_SIDE_SHOW'), !can('request_side_show'))}
            {available('accept_side_show') && button(ui("flush.accept_side_show"), () => act('ACCEPT_SIDE_SHOW'), !can('accept_side_show'), true)}
            {available('decline_side_show') && button(ui("flush.reject_side_show_button"), () => act('DECLINE_SIDE_SHOW'), !can('decline_side_show'))}
            {available('reveal_side_show') && button(ui('flush.reveal_side_show'), () => act('REVEAL_SIDE_SHOW'), !can('reveal_side_show'), true)}
            {available('reveal_cards') && button(ui("common.reveal_cards"), () => act('REVEAL_CARDS'), !can('reveal_cards'), true)}
            {available("fold") && button(ui("flush.fold"), () => setFoldFrom('table'), !can("fold"), false, true)}
          </>}
        </View>
        </ScrollView>
        {!!mine && <HandAreaOutline active={!!gameAttention(snapshot)} />}
      </View>
    </View>
    <Modal transparent visible={comparisonOpen && !resultOpen && !chatOpen} onRequestClose={acknowledge}>
      <View style={s.backdrop}><View style={s.modal} accessibilityViewIsModal testID="flush-private-comparison">
        <Text style={s.title}>{ui("flush.private_side_show")}</Text>
        <Text style={s.text}>{ui("flush.flip_player_s_cards", { "player": comparison ? name(comparison.opponent_id) : '' })}</Text>
        {comparison && <FlushCards key={`side-${comparison.revision}`} cards={comparison.opponent_cards} label={ui("flush.opponent_card")} onComplete={() => setFlippedAll(true)} />}
      </View></View>
    </Modal>
    {!ended && pokeOpen && <PokeComposer recipient={null} connected={social.connected} phrases={social.phrases} onSave={social.save}
      onSend={social.send} onClose={() => setPokeOpen(false)} />}
    <GameRules snapshot={snapshot} visible={rulesExplanationOpen} onClose={() => setRulesExplanationOpen(false)} />
    <RoomSheet visible={foldFrom!==null&&activeGame} presentation="dialog" title={ui('flush.fold_confirmation')} testID="flush-fold-confirmation"
      onClose={()=>{if(foldFrom==='show')setFinalShowOpen(true);setFoldFrom(null);}}>
      <Text style={s.text}>{ui('flush.fold_confirmation_help')}</Text>
      <View style={s.row}>
        {button(ui('flush.confirm_fold'),()=>{if(!can('fold'))return;setFoldFrom(null);act('FOLD');},!can('fold'),false,true)}
        {button(ui('common.keep_playing'),()=>{if(foldFrom==='show')setFinalShowOpen(true);setFoldFrom(null);})}
      </View>
    </RoomSheet>
    <RoomSheet visible={rulesOpen} title={ui("common.game_rules_config")} closeLabel={ui("common.close_game_rules_config")} onClose={() => setRulesOpen(false)} testID="flush-rules-config" scrollable={false}
      footer={canConfigureGameRules(snapshot) ? <FormFooter>{!!(localError || error) && <Text activity accessibilityRole="alert" style={s.error}>{uiLabel(localError || error, 'feedback')}</Text>}<View style={{ gap: 8 }}><RuleProposalButton busy={busy} disabled={!dirty || stale} onPress={save} />{(dirty || stale) && button(ui(stale?'rooms.load_latest_rules':'rooms.revert_changes'), reload, busy)}</View></FormFooter> : undefined}>
      <SettingsTabs selected={rulesTab} onSelect={setRulesTab} tabs={[{id:'rules',label:ui('common.custom_rules')},{id:'bets',label:ui('common.bet_values')}]} /><FormScrollView style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:20,gap:12}}>{rulesContent}</FormScrollView>
    </RoomSheet>
    {/* Automatic results wait for chat; a second modal would trap focus behind it. */}
    <Modal transparent visible={finalShowOpen && (foldFrom===null || !activeGame) && !chatOpen && !stats.open} animationType={Platform.OS === 'web' ? 'none' : 'fade'} onRequestClose={closeFinalShow}>
      <View style={s.backdrop}><View style={s.modal} accessibilityViewIsModal testID="flush-show-overlay">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text accessibilityRole="header" style={s.title}>{finalStage === 'pending' ? ui("flush.final_show") : ui("flush.round_result")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={ui("common.close_final_show")} onPress={closeFinalShow}
            style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Text style={[s.text, { fontSize: 26 }]}>×</Text></Pressable>
        </View>
        {finalStage === 'result' && review && <Text testID="flush-result-winner" accessibilityLiveRegion="polite"
          style={{color:colors.gain,fontFamily:fonts.medium,fontSize:18,textAlign:'center'}}>
          {ui('marriage.winner_player', {player: review.winners.map(name).join(', ')})}
        </Text>}
        {finalStage==='result' && <SettingsTabs selected={roundResultTab} onSelect={setRoundResultTab} tabs={[
          {id:'hands',label:ui('flush.shown_hands')},{id:'results',label:ui('flush.results')},
        ]} />}
        <ScrollView key={finalStage==='result'?roundResultTab:'pending'} style={{minHeight:0,flexShrink:1}} contentContainerStyle={{ gap: 12 }}>
      {finalStage === 'pending' && pub?.pending_show && <View style={s.panel} testID="flush-final-show">
        <Text style={s.title}>{ui("flush.player_shows", { "player": name(pub.pending_show.requester_id) })}</Text>
        {pub.revealed_hands.map(hand => <FlushCards autoReveal key={`${pub.round_number}:${hand.player_id}`} label={ui("flush.player_shown_card", { "player": name(hand.player_id) })}
          cards={hand.cards.map(flushCardId)} />)}
        <Text style={s.text}>{ui("flush.player_can_fold_or_reveal_their_cards", { "player": name(pub.pending_show.target_id) })}</Text>
        {can('reveal_cards') && <View style={s.row}>{button(ui("common.reveal_cards"), () => act('REVEAL_CARDS'), busy, true)}{button(ui("flush.fold"), () => {setFinalShowOpen(false);setFoldFrom('show');}, busy, false, true)}</View>}
      </View>}
      {finalStage === 'result' && review && <View style={s.panel} testID="flush-round-result">
        {roundResultTab==='results' && <View testID="flush-result-summary">
          <RoundResultsTable compact columns={review.settlement ? ['Payout', ui('flush.salami'), 'Net'] : ['Net']}
            rows={(netChanges ?? review.settlement?.payouts ?? []).map(p => {
              const net = netChanges?.find(row => row.player_id === p.player_id)?.amount;
              const payout = review.settlement?.payouts.find(row => row.player_id === p.player_id)?.amount || 0;
              const salami = review.settlement?.salami_transfers?.find(row => row.player_id === p.player_id)?.amount || 0;
              const values = review.settlement ? [{ text: String(payout) }, { text: `${salami > 0 ? '+' : ''}${salami}`, amount: salami }] : [];
              return { id: p.player_id, name: name(p.player_id), avatarUrl: snapshot.players?.find(player => String(player.player_id) === p.player_id)?.avatar_url,
                own: p.player_id === String(snapshot.your_player_id), winner: review.winners.includes(p.player_id),
                values: [...values, { text: net === undefined ? '—' : `${net > 0 ? '+' : ''}${net}`, amount: net }] };
            })} />
        </View>}
        {roundResultTab==='hands' && <View testID="flush-shown-hands" style={{gap:12}}>
          {!review.hands.length && <Text style={s.text}>{ui('flush.no_shown_hands')}</Text>}
          {[...review.hands].sort((a,b) =>
            Number(review.winners.includes(b.player_id)) - Number(review.winners.includes(a.player_id))
          ).map(p => <View key={p.player_id}>
            <Text style={s.text}>{snapshot.practice ? name(p.player_id) : ui("flush.player_s_shown_hand", { player: name(p.player_id) })}{review.winners.includes(p.player_id) ? ` · ${ui("marriage.winner")}` : ''}</Text>
            <FlushCards autoReveal key={`${review.round}:${p.player_id}`} label={ui("common.player_card", {player: name(p.player_id)})} cards={p.cards} />
          </View>)}
        </View>}
        {!snapshot.practice && !ended && pub?.settlement && <Text style={s.text}>{ui("rooms.next_deal_help")}</Text>}
        </View>}
          {!!error && <Text activity accessibilityRole="alert" style={s.error}>{uiLabel(error, 'feedback')}</Text>}
        </ScrollView>
        {!!mine && <HandAreaOutline active={!!gameAttention(snapshot)} />}
      </View></View>
    </Modal>
    <Modal transparent visible={betsOpen} onRequestClose={() => setBetsOpen(false)}>
      <View style={s.backdrop}><View style={s.modal} accessibilityViewIsModal><View style={s.row}><Text style={s.title}>{ui("flush.bet_history")}</Text>{button(ui("common.close_bet"), () => setBetsOpen(false))}</View>
        <FlushBetTable snapshot={snapshot} />
      </View></View>
    </Modal>
    <Modal transparent visible={resultOpen && comparisonOpen && !chatOpen} onRequestClose={acknowledge}>
      <View style={s.backdrop}><View style={s.modal} accessibilityViewIsModal><Text accessibilityRole="alert" style={s.title}>{comparison?.won ? ui("flush.you_stay") : ui("flush.you_lost")}</Text>{button(ui("common.continue"), acknowledge)}</View></View>
    </Modal>
  </View>;
}

const styles = (c: ThemeColors) => StyleSheet.create({
  page: { flex: 1, padding: 12, gap: 8, backgroundColor: c.background },
  mainColumn: { flex: 1, minWidth: 0, minHeight: 0 },
  playViewport: { flex: 1, minHeight: 0 },
  playArea: { flexGrow: 1 },
  handDock: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, flexShrink: 0, borderTopWidth: 0, overflow:'hidden', borderColor: c.tableTrim, paddingTop: 4, paddingBottom: 8, gap: 6, alignItems: 'center' },
  handOverlay: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '94%', zIndex: 50, elevation: 20 },
  cards: { width: 252, height: 148, alignItems: 'center', justifyContent: 'center' },
  scaledCards: { width: 280, height: 172, transform: [{ scale: 0.85 }] },
  status: { color: c.textMuted, fontFamily: fonts.body, fontSize: 13, textAlign: 'center' },
  yourTurn: { color: c.turnText, fontFamily: fonts.medium, backgroundColor: c.turnSurface, borderWidth: 1, borderColor: c.attention, borderRadius: radii.medium, paddingVertical: 6, paddingHorizontal: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, width: '100%', maxWidth: 900 },
  notice: { position: 'absolute', top: 0, left: 72, right: 72 },
  backdrop: { flex: 1, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center', padding: 16 },
  modal: { backgroundColor: c.surface, padding: 16, borderRadius: radii.large, width: '100%', maxWidth: 720, maxHeight: '90%', gap: 12 },
  panel: { backgroundColor: c.surface, padding: 16, borderRadius: radii.large, gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { color: c.text, fontFamily: fonts.medium, fontSize: 20 }, text: { color: c.text, fontFamily: fonts.body, fontSize: 14 },
  button: { justifyContent: 'center', alignItems:'center', minHeight:48, paddingVertical:12, paddingHorizontal:16, borderRadius:radii.medium, borderWidth:1, borderColor:'#8293b4', backgroundColor:'#263650' },
  buttonText: {color:'#fff7e6',fontFamily:fonts.medium,fontSize:14},
  primaryButton: {backgroundColor:'#edc44f',borderColor:'#edc44f'},
  primaryButtonText: {color:'#20202a'},
  dangerButton: {backgroundColor:'#1b263e',borderColor:'#e78ba0'},
  dangerButtonText: {color:'#ffb9c6'},
  handVisibility: {alignSelf:'stretch',flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',paddingHorizontal:12,paddingTop:4},
  handVisibilityText: {color:c.textMuted,fontFamily:fonts.medium,fontSize:12},
  chosen: { borderColor: c.accent, backgroundColor: c.surfaceSelected },
  field: { gap: 6 }, input: { padding: 12, borderRadius: radii.medium, borderWidth: 1, borderColor: c.border, color: c.text },
  error: { color: c.danger, fontFamily: fonts.body },
});
