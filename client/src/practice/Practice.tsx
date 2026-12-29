import { TableExitContext, TableExitIcons } from '../components/TableExitActions';
import { PracticeConfigContext } from '../components/GameMenu';
import { RoomSheet } from '../components/RoomSheet';
import { config, fields, options, type Config } from './config';
import { MarriageRoundResults } from '../components/MarriageRoundResults';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { MarriageMeldCards } from '../components/MarriageMeldCards';
import { CompactCardFace } from '../components/CompactCardFace';
import { physicalLabel } from '../multiplayer/marriage';
import { HatterikaGame } from '../screens/HatterikaRoom';
import { botSchedule, lobby, lockBot, practiceMove, practiceView, restorePractice, type PracticeTable } from './hatterika';
import { PracticeBanner } from './PracticeBanner';
import type { PracticeAlerts } from './alerts';
import type { Invitation } from '../multiplayer/invitations';
import { GameModalRoot, GameModalContent } from '../components/GameModal';
import { AppText as Text } from '../components/AppText';
import { BrandLogo, GameIcon, HeaderHomeContext } from '../components/BrandArt';
import { useTableTheme } from '../TableThemeProvider';
import { fonts, radii, useTheme, ThemeContext } from '../theme';
import { gameLabel } from '../i18n/display';
import { ui } from '../i18n/copy';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { LiveGameTable } from '../screens/LiveGameTable';
import { FlushTable } from '../screens/FlushTable';
import { MarriageTable } from '../screens/MarriageTable';
import {
  botDelay,
  countFor,
  games,
  levels,
  record,
  restore,
  snapshot,
  start,
  step,
  type Match,
  type Progress,
} from './session';
import { botName } from './bots';
import type { Difficulty, Game } from './cards';

const noop = () => {};
const appActive = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
const social = { connected: true, phrases: [], send: async () => {}, save: async () => {} };
// Finish outstanding saves before reopening practice, even across modal mounts.
let writes = Promise.resolve();

// Mount only while bidding. A human bid must not restart the bot timers.
function PracticeBids({ table, update }: {
  table: PracticeTable['table'];
  update: React.Dispatch<React.SetStateAction<PracticeTable>>;
}) {
  const [schedule] = useState(() => botSchedule(table));
  useEffect(() => {
    const timers = schedule.map(({ seat, delay }) =>
      setTimeout(() => {
        if (appActive()) update((state) => lockBot(state, seat));
      }, delay)
    );
    return () => timers.forEach(clearTimeout);
  }, [schedule, update]);
  return null;
}

export function Practice({
  userId,
  avatar,
  name,
  onSignIn,
  online,
  onExit,
}: {
  online?: { feed: PracticeAlerts; open: (target?: Invitation) => void };
  userId?: string;
  avatar?: string | null;
  name?: string;
  onSignIn?: () => void;
  onExit: () => void;
}) {
  useUiLanguage();
  const { colors: lobbyColors } = useTheme(),
    { theme } = useTableTheme(),
    insets = useSafeAreaInsets();
  const key = 'bhidne.practice.v1.' + (userId ? 'account.' + userId : 'guest');
  const [progress, setProgress] = useState<Progress>();
  const [storageError, setStorageError] = useState(false);
  const [hatterika, showHatterika] = useState(false);
  const [practice, setPractice] = useState(() => lobby());
  const [game, choose] = useState<Game>();
  const [difficulty, level] = useState<Difficulty>('normal');
  const [count, players] = useState(4);
  const [preferences, setPreferences] = useState(() => config());
  const [editing, edit] = useState(false);
  const [match, setMatch] = useState<Match>();
  const [paused, pause] = useState(false);
  const [replace, confirm] = useState(false);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(appActive);
  const latest = useRef<Match | undefined>(undefined);
  const leaving = useRef(false);
  const mounted = useRef(false);
  const me = name || ui('common.you');
  const player = (i: number) => (i && match ? botName(match.bots[i - 1], me) : me);
  const round = match?.round,
    finished = !!round?.winners;
  const [flushResultClosed, setFlushResultClosed] = useState(false);
  const showingFlushResult = round?.game === 'flush' && finished && !flushResultClosed;
  const atTable = !!match && (!finished || showingFlushResult);
  const playing = atTable && !finished && !paused;
  const c = atTable || hatterika ? theme.colors : lobbyColors;
  useEffect(() => {
    let alive = true;
    mounted.current = true;
    const loadHatterika = writes
      .then(() => AsyncStorage.getItem(key + '.hatterika'))
      .then((raw) => {
        if (alive && raw) {
          const saved = JSON.parse(raw);
          if (
            saved?.table?.players?.length >= 2 &&
            saved.table.players.length <= 5 &&
            saved.bots?.length === (saved.table.match ? saved.table.players.length - 1 : 0) &&
            Array.isArray(saved.deck)
          )
            setPractice(restorePractice(saved));
        }
      })
      .catch(() => {
        if (alive) setStorageError(true);
      });
    void loadHatterika
      .then(() => AsyncStorage.getItem(key))
      .then((raw) => {
        if (alive) setProgress(restore(raw));
      })
      .catch(() => {
        if (alive) {
          setStorageError(true);
          setProgress(restore(null));
        }
      });
    // App visibility suspends bot timers independently of the player's pause menu.
    const sub = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => {
      alive = false;
      mounted.current = false;
      sub.remove();
    };
  }, [key]);

  useEffect(() => {
    if (!hatterika) return;
    void persist(practice, key + '.hatterika');
  }, [hatterika, practice, key]);

  function commit(next: Match) {
    if (!progress || leaving.current) return;
    if (next === latest.current) {
      setError(true);
      return;
    }
    latest.current = next;
    setMatch(next);
    setFlushResultClosed(false);
    setError(false);
    pause(false);
    confirm(false);
    const updated = record(progress, next);
    setProgress(updated);
    void persist(updated);
  }
  function persist(data: Progress | PracticeTable, storageKey = key) {
    const pending = writes.then(() => AsyncStorage.setItem(storageKey, JSON.stringify(data)));
    writes = pending.catch(() => {
      if (mounted.current) setStorageError(true);
    });
    return pending;
  }

  async function leavePractice(destination: () => void) {
    if (leaving.current || !progress) return;
    leaving.current = true;
    try {
      if (hatterika) await persist(practice, key + '.hatterika');
      else await persist(progress);
      if (mounted.current) {
        setStorageError(false);
        destination();
      }
    } catch {
      // Keep the game available and show the storage warning before any unsaved exit.
    } finally {
      leaving.current = false;
    }
  }

  async function openOnline(target?: Invitation) {
    if (!online || leaving.current || latest.current !== match) return;
    const alert = online.feed.current();
    if (!alert) return;
    if ((!hatterika && !atTable) || !progress) return online.open(target);
    edit(false);
    pause(true);
    await leavePractice(() => {
      const current = online.feed.current();
      if (current?.id === alert.id && (current.kind !== 'offer' || current.expires > Date.now()))
        online.open(target);
    });
  }
  useEffect(() => {
    if (editing || !match || !playing || !active || !match.round.turn) return;
    const s = match.round;
    const timer = setTimeout(
      () => {
        if (latest.current === match && appActive()) {
          const next = step(match);
          if (next === match) {
            setError(true);
            pause(true);
          } else commit(next);
        }
      },
      botDelay(s)
    );
    return () => clearTimeout(timer);
  }, [match, playing, active, editing]);

  function picker() {
    showHatterika(false);
    latest.current = undefined;
    setMatch(undefined);
    choose(undefined);
    pause(false);
    confirm(false);
    setError(false);
  }
  function back() {
    if (leaving.current) return;
    if (paused) pause(false);
    else if (editing) edit(false);
    else if (replace) confirm(false);
    else if (showingFlushResult) setFlushResultClosed(true);
    else if (hatterika || playing) pause(true);
    else if (game) picker();
    else onExit();
  }
  const saved = game && progress?.saved[game];
  const button = (id: string, label: string, action: () => void, primary = false, selected = false) => (
    <Pressable
      key={id}
      testID={'practice-' + id}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={action}
      style={({ pressed }) => ({
        backgroundColor: primary ? c.accent : selected ? c.surfaceSelected : c.surfaceRaised,
        borderWidth: 1,
        borderColor: selected || primary ? c.accent : c.borderSubtle,
        borderRadius: radii.medium,
        flexGrow: 1,
        minHeight: 48,
        padding: 10,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text
        style={{
          color: primary ? c.background : c.text,
          fontSize: 16,
          fontFamily: fonts.medium,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const label = { fontFamily: fonts.medium, color: c.text, fontSize: 16 };
  const detail = { fontFamily: fonts.body, color: c.textMuted, fontSize: 14, lineHeight: 21 };
  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 };
  const title = { fontFamily: fonts.editorial, fontSize: 28, textAlign: 'center' as const, color: c.text };
  const alert = storageError && (
    <Text accessibilityRole="alert" style={{ color: c.danger }}>
      {ui('rooms.practice_storage')}
    </Text>
  );
  const inProgress = hatterika ? !!practice.table.match && !practice.table.finished : atTable && !finished;
  const exitDialog = paused && (
    <RoomSheet
      visible
      presentation="dialog"
      testID="practice-exit-dialog"
      title={ui('rooms.practice_leave_title')}
      closeLabel={ui('common.cancel')}
      onClose={back}
    >
      <View style={{ gap: 12 }}>
        {error && <Text accessibilityRole="alert" style={{ color: c.danger }}>{ui('rooms.practice_invalid')}</Text>}
        {storageError ? alert : inProgress && <Text style={detail}>{ui('rooms.practice_resume_hint')}</Text>}
        {inProgress && button('continue', ui('rooms.practice_resume'), back, true)}
        {button('exit', ui(inProgress ? 'rooms.practice_exit' : 'rooms.practice_leave'), () => void leavePractice(onExit), !inProgress)}
        {button('change', ui('rooms.practice_change'), () => void leavePractice(picker))}
        {!inProgress && button('continue', ui('common.cancel'), back)}
        {storageError && button('unsaved-exit', ui('rooms.practice_discard_exit'), onExit)}
      </View>
    </RoomSheet>
  );
  const current = round?.config ?? preferences;
  const result = match && round?.game === 'marriage' && finished ? snapshot(match, me, avatar) : null;
  function updateSettings(changes: Partial<Config>, nextLevel = round?.difficulty ?? difficulty) {
    if (changes.scoring) {
      const preset = config(changes);
      changes = { ...changes, tunnelaBonus: preset.tunnelaBonus, dubleeBonus: preset.dubleeBonus };
    }
    const updated = { ...current, ...changes };
    level(nextLevel);
    setPreferences({ ...preferences, ...changes });
    if (match && !match.round.winners)
      commit({ ...match, round: { ...match.round, config: updated, difficulty: nextLevel } });
  }
  function optionLabel(key: keyof Config, value: Config[keyof Config]) {
    if (typeof value === 'boolean') return ui(value ? 'common.on' : 'common.off');
    if (typeof value === 'string') return ui(`rooms.practice_${value}`);
    if (!value && (key === 'blindShow' || key === 'sideShow')) return ui('common.off');
    return String(value);
  }
  function setting(key: keyof Config) {
    if (key === 'tunnelaBonus' && current.scoring === 'simple') return null;
    if (key === 'sideShow' && (match ? countFor(match) : count) < 3) return null;
    const title = ui(`rooms.practice_${key}`);
    if (playing && key !== 'speed')
      return (
        <View key={key} style={{ ...row, justifyContent: 'space-between' }}>
          <Text style={{ ...detail, flexShrink: 1 }}>{title}</Text>
          <Text style={label}>{optionLabel(key, current[key])}</Text>
        </View>
      );
    return (
      <View key={key} style={{ gap: 8 }}>
        <Text style={label}>{title}</Text>
        <View style={row}>
          {options[key].map((value) =>
            button(
              key + '-' + value,
              optionLabel(key, value),
              () => updateSettings({ [key]: value }),
              false,
              current[key] === value
            )
          )}
        </View>
      </View>
    );
  }
  const settings = editing && game && (
    <RoomSheet
      visible
      title={ui('common.game_rules_config')}
      testID="practice-config"
      onClose={() => edit(false)}
      footer={<View style={{ padding: 12 }}>{button('done', ui('common.done'), () => edit(false), true)}</View>}
    >
      <View style={{ gap: 16 }}>
        <Text style={label}>{ui('rooms.practice_difficulty')}</Text>
        <View style={row}>
          {levels.map((d) =>
            button(
              'level-' + d,
              ui(`rooms.practice_${d}`),
              () => updateSettings({}, d),
              false,
              d === (round?.difficulty ?? difficulty)
            )
          )}
        </View>
        {setting('speed')}
        <Text style={{ ...label, borderTopWidth: 1, borderColor: c.borderSubtle, paddingTop: 16 }}>
          {gameLabel(game)}
        </Text>
        {playing && <Text style={detail}>{ui('rooms.practice_locked')}</Text>}
        {fields[game].map(setting)}
      </View>
    </RoomSheet>
  );
  function table(m: Match) {
    const props = {
      snapshot: snapshot(m, me, avatar),
      busy: false,
      connectionReady: true,
      social,
      error: error ? ui('rooms.practice_invalid') : '',
      onBack: back,
      onAction: (command: string, payload?: object) => {
        if (playing && latest.current === m && !m.round.turn) commit(step(m, { command, payload }));
      },
      onStart: noop,
      onSave: noop,
      onNewGame: picker,
      onTableAction: noop,
    };
    switch (m.round.game) {
      case 'marriage':
        return <MarriageTable {...props} />;
      case 'callbreak':
        return <LiveGameTable {...props} onNextDeal={noop} />;
      case 'flush':
        return <FlushTable {...props} onLock={noop} onResultClose={() => setFlushResultClosed(true)} />;
    }
  }
  if (hatterika)
    return (
      <GameModalRoot visible onRequestClose={back} animationType="fade">
        <HeaderHomeContext.Provider value={back}>
          <ThemeContext.Provider value={theme}>
            <GameModalContent>
              {alert}
              <HatterikaGame
                mode="practice"
                table={practiceView(practice, me, avatar)}
                me="0"
                busy={paused}
                path={ui('rooms.bot_practice')}
                close={back}
                send={async (kind, card) => {
                  setPractice((state) => practiceMove(state, kind, card));
                  return true;
                }}
              >
                {active && !paused && (
                  <PracticeBids
                    key={practice.table.match + '-' + practice.table.rounds.length}
                    table={practice.table}
                    update={setPractice}
                  />
                )}
              </HatterikaGame>
              {exitDialog}
              {online && <PracticeBanner feed={online.feed} open={openOnline} />}
            </GameModalContent>
          </ThemeContext.Provider>
        </HeaderHomeContext.Provider>
      </GameModalRoot>
    );
  return (
    <GameModalRoot visible onRequestClose={back} animationType="fade">
      <HeaderHomeContext.Provider value={atTable ? back : onExit}>
        <View
          testID="practice"
          style={{
            flex: 1,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            backgroundColor: c.background,
          }}
        >
          {alert}
          {atTable && match ? (
            <ThemeContext.Provider value={theme}>
              <PracticeConfigContext.Provider value={() => edit(true)}>
                <GameModalContent>
                  <TableExitContext.Provider value={<TableExitIcons practice leave={back} />}>
                    {table(match)}
                  </TableExitContext.Provider>
                  {settings}
                  {exitDialog}
                </GameModalContent>
              </PracticeConfigContext.Provider>
            </ThemeContext.Provider>
          ) : (
            <GameModalContent>
              <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20 }}>
                <View
                  style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 16, marginVertical: 'auto' }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Pressable
                      testID="practice-back"
                      accessibilityRole="button"
                      accessibilityLabel={ui('common.back')}
                      onPress={back}
                      style={{ width: 44, height: 44, justifyContent: 'center' }}
                    >
                      <Ionicons name="arrow-back" size={25} color={c.text} />
                    </Pressable>
                    <BrandLogo />
                    <View style={{ width: 44 }} />
                  </View>
                  <Text style={{ ...detail, textAlign: 'center', color: c.accent }}>
                    {ui('rooms.bot_practice')}
                  </Text>
                  {progress && !game && (
                    <>
                      <Text accessibilityRole="header" style={title}>
                        {ui('rooms.practice_choose')}
                      </Text>
                      {[...games, 'hatterika' as const].map((g) => {
                        const stats = g === 'hatterika' ? undefined : progress.stats[g];
                        return (
                          <Pressable
                            key={g}
                            testID={'practice-' + g}
                            accessibilityRole="button"
                            onPress={() => {
                              if (g === 'hatterika') return showHatterika(true);
                              choose(g);
                              players(4);
                              level('normal');
                            }}
                            style={({ pressed }) => ({
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 14,
                              padding: 16,
                              borderRadius: radii.large,
                              borderWidth: 1,
                              borderColor: c.tableTrim,
                              backgroundColor: pressed ? c.surfaceSelected : c.surface,
                            })}
                          >
                            <GameIcon game={g} />
                            <View style={{ flex: 1, gap: 3 }}>
                              <Text style={{ ...label, fontSize: 20 }}>{gameLabel(g)}</Text>
                              {stats && <Text style={detail}>{ui('rooms.practice_stats', stats)}</Text>}
                              {(g === 'hatterika'
                                ? practice.table.match && !practice.table.finished
                                : progress.saved[g]) && (
                                <Text style={{ ...detail, color: c.accent }}>
                                  {ui('rooms.practice_resume')}
                                </Text>
                              )}
                            </View>
                            <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
                          </Pressable>
                        );
                      })}
                      <Text style={{ ...detail, textAlign: 'center' }}>{ui('rooms.practice_detail')}</Text>
                    </>
                  )}
                  {game && (
                    <>
                      <View style={{ alignSelf: 'center' }}>
                        <GameIcon game={game} size={70} />
                      </View>
                      <Text accessibilityRole="header" style={title}>
                        {gameLabel(game)}
                      </Text>
                      {match && round?.winners ? (
                        <>
                          <Text style={title}>
                            {ui(round.winners.includes(0) ? 'rooms.practice_win' : 'rooms.practice_result')}
                          </Text>
                          <Text style={label}>
                            {ui('rooms.practice_winner', { name: round.winners.map(player).join(', ') })}
                          </Text>
                          {result?.marriage?.public.scores && (
                            <MarriageRoundResults snapshot={result} scores={result.marriage.public.scores} />
                          )}
                          {round.game !== 'marriage' && Array.from({ length: countFor(match) }, (_, i) => (
                            <View key={i} style={{ ...row, justifyContent: 'space-between' }}>
                              <Text style={label}>{player(i)}</Text>
                              {round.game === 'callbreak' ? (
                                <Text style={detail}>
                                  {ui('rooms.practice_bid', { bid: round.bids[i], won: round.won[i] })} ·{' '}
                                  {(round.scores[i] / 10).toFixed(1)}
                                </Text>
                              ) : (
                                <Text style={detail}>
                                  {round.hands[i].map((face) => physicalLabel('D0:' + face)).join('  ')} ·{' '}
                                  {(round.winners?.includes(i)
                                    ? round.players.reduce((n, p) => n + p.total_contribution, 0)
                                    : 0) - round.players[i].total_contribution}
                                </Text>
                              )}
                            </View>
                          ))}
                          {round.game === 'marriage' && round.winning && (
                            <>
                              <Text style={label}>{ui('marriage.final_combo')}</Text>
                              {round.tiplu && (
                                <View testID="practice-result-maal" style={{ ...row, alignItems: 'center' }}>
                                  <Text style={{ ...label, color: c.accent }}>{ui('marriage.maal')}</Text>
                                  <View accessible accessibilityRole="image" accessibilityLabel={physicalLabel(round.tiplu.card_id)}
                                    style={{ width: 54, height: 78, borderRadius: 7, borderWidth: 1,
                                      borderColor: c.cardBorder, backgroundColor: c.cardFace,
                                      alignItems: 'center', justifyContent: 'center' }}>
                                    <CompactCardFace rank={round.tiplu.rank} suit={round.tiplu.suit} />
                                  </View>
                                </View>
                              )}
                              <MarriageMeldCards groups={round.winning} />
                            </>
                          )}
                          {button(
                            'again',
                            ui('rooms.play_again'),
                            () => commit(start(game, round.difficulty, countFor(match), me, round.config)),
                            true
                          )}
                          {button('change', ui('rooms.practice_change'), picker)}
                          {onSignIn &&
                            button('online', ui('rooms.practice_online'), () => {
                              onExit();
                              onSignIn();
                            })}
                          {button('exit', ui('rooms.practice_leave'), onExit)}
                        </>
                      ) : (
                        <>
                          <Text style={{ ...detail, textAlign: 'center' }}>{ui(`rooms.practice_${game}`)}</Text>
                          {saved && !replace && (
                            <>
                              <Text style={detail}>
                                {ui('rooms.practice_saved')} · {ui(`rooms.practice_${saved.round.difficulty}`)} ·{' '}
                                {ui('rooms.count_players', { count: countFor(saved) })}
                              </Text>
                              {button('resume', ui('rooms.practice_resume'), () => commit(saved), true)}
                            </>
                          )}
                          <Text style={label}>{ui('rooms.practice_difficulty')}</Text>
                          <View style={row}>
                            {levels.map((d) =>
                              button(d, ui(`rooms.practice_${d}`), () => level(d), false, d === difficulty)
                            )}
                          </View>
                          <Text style={label}>{ui('rooms.practice_count')}</Text>
                          <View style={row}>
                            {(game === 'callbreak' ? [4] : [2, 3, 4, 5]).map((n) =>
                              button('count-' + n, String(n), () => players(n), false, n === count)
                            )}
                          </View>
                          {button('settings', ui('common.game_rules_config'), () => edit(true))}
                          {replace && (
                            <Text accessibilityRole="alert" style={label}>
                              {ui('rooms.practice_confirm')}
                            </Text>
                          )}
                          {button(
                            'start',
                            ui(saved ? 'rooms.practice_replace' : 'rooms.practice_start'),
                            () => {
                              if (saved && !replace) confirm(true);
                              else commit(start(game, difficulty, count, me, preferences));
                            },
                            !saved || replace
                          )}
                          {replace && button('cancel', ui('common.back'), () => confirm(false))}
                        </>
                      )}
                    </>
                  )}
                </View>
              </ScrollView>
              {settings}
            </GameModalContent>
          )}
          {online && <PracticeBanner feed={online.feed} open={openOnline} />}
        </View>
      </HeaderHomeContext.Provider>
    </GameModalRoot>
  );
}
