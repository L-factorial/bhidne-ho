import { InvitePicker } from '../components/CreateTableForm';
import { RoomMemberDetails } from '../components/RoomMemberDetails';
import { RoomSheet } from '../components/RoomSheet';
import { request } from '../multiplayer/api';
import { playerError } from '../multiplayer/playerError';
import type { InvitePlayer } from '../multiplayer/inviteSuggestions';
import type { Player } from '../hatterika/table';
import { useLiveWinOpacity } from '../multiplayer/useLiveWinOpacity';
import { FloatingTableAction } from '../components/FloatingTableAction';
import { WaitingHandArea } from '../components/WaitingHandArea';
import { useHandDrawer } from '../multiplayer/handDrawer';
import { TableInviteSheet } from '../components/TableInviteSheet';
import type { RoomSnapshot } from './LiveGameTable';
import { sessionNow, sessionTime } from '../multiplayer/tableSession';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';
import { FittedGameTable } from '../components/FittedGameTable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GameModalRoot, GameModalContent } from '../components/GameModal';
import { AppText as Text } from '../components/AppText';
import { GameTableHeader } from '../components/GameTableHeader';
import { RulesSheet } from '../components/GameRules';
import { ExitDialog, TableExitContext, TableExitIcons } from '../components/TableExitActions';
import { fonts, ThemeContext, useTheme } from '../theme';
import { useTableTheme } from '../TableThemeProvider';
import { ui } from '../i18n/copy';
import { useUiLanguage } from '../i18n/useUiLanguage';
import type { Session, Room } from '../multiplayer/session';
import { useRoundPlayback } from '../hatterika/roundPlayback';
import { RoomSocial } from '../hatterika/RoomSocial';
import { signed, useGame, useReservedTable } from '../hatterika/table';
import { Button, Board, Hand, Summary, name } from '../hatterika/Board';

type Props = { room: Room; session: Session };
export function HatterikaResume({ room, session, resume }: Props & { resume: () => void }) {
  const reserved = useReservedTable(session, true);
  if (reserved?.room_id !== room.room_id) return null;
  return <Button label={ui('rooms.return_to_table_tablename',{tableName:ui('hatterika.title')})} onPress={resume}/>;
}

export function HatterikaRoom({ room, session, close }: { room?: Room; session: Session; close: () => void }) {
  const { theme } = useTableTheme();
  return (
    <GameModalRoot visible={!!room} onRequestClose={close}>
      {room && (
        <ThemeContext.Provider value={theme}>
          <Game key={room.room_id} session={session} room={room} close={close} />
        </ThemeContext.Provider>
      )}
    </GameModalRoot>
  );
}

function Game({ room, session, close }: Props & { close: () => void }) {
  const game = useGame(room.room_id, session);
  const [player,setPlayer] = useState<Player>();
  const [inviting,setInviting] = useState(false);
  const t = game.table;
  const canInvite = t?.seated && !t.released && t.players.length < 5 && (!t.match || t.finished);
  useEffect(() => {
    if (!canInvite) setInviting(false);
  }, [canInvite]);
  const content = <><HatterikaGame {...game} onPlayer={setPlayer} onInvite={canInvite ? ()=>setInviting(true) : undefined} mode="room" me={session.user_id} path={room.name} close={close} />
    {player && <RoomMemberDetails member={{user_id:player.id,display_name:player.name,avatar_url:player.avatar}}
      session={session} onClose={()=>setPlayer(undefined)}/>}
    {inviting && canInvite && <InviteSheet room={room} session={session} version={t.version} close={()=>setInviting(false)}/>}
  </>;
  if (!t?.match || !t.seated) return <GameModalContent>{content}</GameModalContent>;
  return (
    <RoomSocial key={t.match} table={t} session={session} room={room.room_id} connected={game.error !== 'refresh'}>
      {content}
    </RoomSocial>
  );
}

function InviteSheet({room,session,version,close}: Props & {version:string;close:()=>void}) {
  const {colors:c}=useTheme();
  const [invitees,setInvitees]=useState<InvitePlayer[]>([]);
  const [pending,setPending]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [sent,setSent]=useState(false);
  async function invite(){
    setBusy(true);setError('');
    try {
      await request('/hatterika/'+encodeURIComponent(room.room_id),session,
        {kind:'invite',version,invitees:invitees.map(p=>p.user_id)});
      setSent(true);
    } catch(reason){setError(playerError(reason));}
    finally{setBusy(false);}
  }
  return <RoomSheet visible title={ui('rooms.invite_people')} onClose={close}>
    {sent ? <Text accessibilityLiveRegion="polite" style={{color:c.text}}>{ui('rooms.invitations_sent')}</Text> : <>
      <InvitePicker hatterika {...{session,invitees,setInvitees,busy}} onUnselectedInviteQueryChange={setPending}/>
      {!!error && <Text accessibilityRole="alert" style={{color:c.danger}}>{error}</Text>}
      <Button primary disabled={busy||pending||!invitees.length} label={ui('rooms.send_invitations')} onPress={()=>void invite()}/>
    </>}
  </RoomSheet>;
}

function RoomClock({ remaining, idle }: { remaining: number; idle: boolean }) {
  const { colors } = useTheme();
  const [seconds, setSeconds] = useState(() => Math.ceil(remaining / 1000));
  useEffect(() => {
    const deadline = Date.now() + remaining;
    const refresh = () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    refresh();
    const timer = setInterval(refresh, 250);
    return () => clearInterval(timer);
  }, [remaining]);
  const time = sessionTime(seconds);
  const color = seconds <= 30 ? colors.danger : colors.accent;
  return (
    <View testID="hatterika-clock" accessible accessibilityLabel={ui(idle ? 'rooms.session_idle' : 'hatterika.bidTime', { time })}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Ionicons name={idle ? 'hourglass-outline' : 'stopwatch-outline'} size={16} color={color} />
      <Text style={{ color, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] }}>{time}</Text>
    </View>
  );
}

export function HostedHatterika({snapshot, session, roomId, busy, error, close, action, control}: {
  snapshot: RoomSnapshot; session: Session; roomId: string; busy: boolean; error: string; close: () => void;
  action: (command:string, payload:object) => Promise<void>;
  control: (suffix:string, payload?:object) => Promise<boolean | undefined>;
}) {
  const [player, setPlayer] = useState<Player>();
  const [inviting, setInviting] = useState(false);
  const t = snapshot.hatterika;
  const me = snapshot.table?.current_user;
  const clock = snapshot.session;
  const deadline = clock?.idle_deadline ?? clock?.required_actions[0]?.deadline;
  if (!t || !snapshot.match_id || !me) return null;
  const canInvite = me.is_seated && snapshot.status === 'waiting' && t.players.length < 5;
  return <>
    <HatterikaGame hosted={{roomId,matchId:snapshot.match_id}} mode="room" me={session.user_id} path={snapshot.table_name || roomId}
      table={{...t, seated:me.is_seated, host:!!snapshot.is_creator,
        remaining_ms:deadline == null ? undefined : Math.max(0, (deadline-sessionNow())*1000)}}
      busy={busy} error={error} close={close} onPlayer={setPlayer}
      onInvite={canInvite ? ()=>setInviting(true) : undefined}
      send={async (kind, card) => {
        if (kind === 'bid') {
          await action('BID', {card, round:t.rounds.length+1});
          return true;
        }
        if (kind === 'start') return control(t.finished ? '/table/next-match' : '/start');
        if (kind === 'join' || kind === 'end' || kind === 'leave') return control('/'+kind);
        return false;
      }} />
    {player && <RoomMemberDetails member={{user_id:player.id,display_name:player.name,avatar_url:player.avatar}}
      session={session} onClose={()=>setPlayer(undefined)} />}
    {inviting && canInvite && <TableInviteSheet visible session={session} roomId={roomId}
      matchId={snapshot.match_id} onClose={()=>setInviting(false)} />}
  </>;
}

export function HatterikaGame({
  hosted,
  onPlayer, onInvite,
  table: t,
  send,
  busy,
  error,
  mode,
  path,
  me,
  close,
  status,
  children,
}: {
  hosted?: {roomId:string;matchId:string};
  onPlayer?: (player:Player)=>void;
  onInvite?: ()=>void;
  children?: import('react').ReactNode;
  mode: 'room' | 'public' | 'practice';
  path: string;
  me: string;
  close: () => void;
  status?: string;
  table?: import('../hatterika/table').Table;
  busy: boolean;
  error?: string;
  send: (kind: import('../hatterika/table').Change | 'bid', card?: number) => Promise<boolean | undefined>;
}) {
  useUiLanguage();
  const { colors: c } = useTheme(),
    insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<'game' | 'table' | 'end' | 'leave' | 'rules'>();
  const tray = useHandDrawer(false);
  const playback = useRoundPlayback(t);
  const playing = !!playback;
  useLayoutEffect(() => {
    if (playing) setSheet((current) => (current === 'game' || current === 'table' ? undefined : current));
  }, [playing]);

  const active = !!t?.match && !t.finished;
  const canEnd = mode === 'room' && t?.host && !t.released && (active || !playing);
  const scoreOpacity = useLiveWinOpacity(active || playing);
  const key = t?.match + '-' + t?.rounds.length;
  const reveal = t && (playing || t.finished) ? t.rounds[t.rounds.length - 1] : undefined;
  const waiting = mode === 'room' && t?.seated && !active && !reveal && !playing;
  const removeBot = t?.host && (mode !== 'practice' || t.players.length > 2) && t.players.some((p) => p.bot);
  const center = waiting ? (
    <View style={{ width: '42%', alignItems: 'center', gap: 6 }}>
      <Text style={{ color: c.text, fontFamily: fonts.medium, textAlign: 'center', fontSize: 13 }}>
        {ui('hatterika.seats')}
      </Text>
      {t.host ? (
        <FloatingTableAction testID="hatterika-center-start" label={ui('hatterika.start')}
          disabled={busy || t.players.length < 2} onPress={() => void send('start')} />
      ) : (
        <Text style={{ color: c.textMuted, textAlign: 'center' }}>{ui('hatterika.wait')}</Text>
      )}
    </View>
  ) : undefined;
  const winners = t?.players.filter((p) => p.winner).map((p) => name(p, me)) ?? [];
  const dismiss = () => setSheet(undefined);
  const row = {
    flexDirection: 'row' as const,
    gap: 6,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    flexWrap: 'wrap' as const,
  };
  return (
    <View
      style={{ flex: 1, paddingTop: hosted ? 0 : insets.top, paddingBottom: hosted ? 0 : insets.bottom, backgroundColor: c.background }}
    >
      {active && !playing && children}
      <GameTableHeader
        loading={busy || (!t && !error)}
        title={ui('hatterika.title')}
        path={path}
        practice={mode === 'practice'}
        publicPlay={mode === 'public'}
        finished={t?.finished}
        game="hatterika"
        roomId={hosted?.roomId} matchId={hosted?.matchId} tableName={hosted ? path : undefined}
        showShare={!!hosted}
        onBack={close}
        drawerMetadata={<Text style={{ color: c.textMuted, padding: 8 }}>{path}</Text>}
      >
        {(hide) => (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                hide();
                setSheet('rules');
              }}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 }}
            >
              <Ionicons name="document-text-outline" size={22} color={c.accent} />
              <Text style={{ color: c.text, fontFamily: fonts.medium }}>{ui('common.game_rules')}</Text>
            </Pressable>
            {mode === 'room' && t?.seated && (
              <View style={{ gap: 8 }}>
                {canEnd && (
                  <Button
                    label={ui('hatterika.end')}
                    onPress={() => {
                      hide();
                      setSheet('end');
                    }}
                  />
                )}
                <Button
                  label={ui('hatterika.leave')}
                  onPress={() => {
                    hide();
                    setSheet('leave');
                  }}
                />
              </View>
            )}
          </>
        )}
      </GameTableHeader>
      {sheet === 'rules' && (
        <RulesSheet
          visible
          onClose={dismiss}
          sections={[
            ['hatterika.title', 'hatterika.intro'],
            ['hatterika.bidding', 'hatterika.biddingHelp'],
            ['hatterika.clashes', 'hatterika.clashesHelp'],
            ['hatterika.scoring', 'hatterika.scoringHelp'],
            ['hatterika.carryRule', 'hatterika.carryHelp'],
            ['hatterika.winning', mode === 'room' ? 'hatterika.roomWinningHelp' : 'hatterika.winningHelp'],
          ]}
        />
      )}
      {error && !t?.seated_elsewhere && (
        <Text accessibilityRole="alert" style={{ color: c.danger, textAlign: 'center' }}>
          {mode === 'public' || hosted ? error : ui(error === 'occupied' ? 'feedback.leave_first'
            : error === 'other_seated' ? 'feedback.player_seated'
            : error === 'refresh' ? 'hatterika.refresh' : 'hatterika.changed')}
        </Text>
      )}
      {t?.seated_elsewhere ? (
        <View style={{ padding: 16, gap: 16 }}>
          <Text accessibilityRole="alert" style={{ color: c.warning }}>{ui('feedback.leave_first')}</Text>
          <Button label={ui('common.back_to_room')} onPress={close} />
        </View>
      ) : !t ? null : (
        <>
          {t.seated && (
            <View
              style={[
                row,
                { justifyContent: 'space-between', paddingHorizontal: 8, backgroundColor: c.surface },
              ]}
            >
              {!playing && status && (
                <Text style={{ color: c.accent, fontFamily: fonts.medium }}>{status}</Text>
              )}
              {mode === 'room' && t.remaining_ms != null && (
                <RoomClock key={key} remaining={t.remaining_ms} idle={!active} />
              )}
              {(['game', 'table'] as const)
                .filter((kind) => mode !== 'public' || kind === 'game')
                .map((kind) => (
                  <Pressable
                    key={kind}
                    accessibilityRole="button"
                    testID={'hatterika-' + kind + '-summary'}
                    disabled={playing}
                    onPress={() => setSheet(kind)}
                    style={[row, { minHeight: 48, flexWrap: 'nowrap' }]}
                  >
                    <Ionicons
                      name={kind === 'game' ? 'stats-chart-outline' : 'receipt-outline'}
                      size={17}
                      color={c.accent}
                    />
                    <Text style={{ color: c.text, fontFamily: fonts.medium, fontSize: 13 }}>
                      {ui(kind === 'game' ? 'common.game_stats' : 'common.table_summary')}
                    </Text>
                  </Pressable>
                ))}
            </View>
          )}
          <View style={{ flex: 1, minHeight: 0 }}>
            <View style={{ flex: 1, minHeight: 0, marginBottom: active && t.seated && !reveal ? 72 : 0 }}>
              <FittedGameTable testID="hatterika-play-viewport">
                <Board center={center} onInvite={playing ? undefined : onInvite}
                  busy={busy} onPlayer={onPlayer} scoreOpacity={scoreOpacity} table={t} me={me} reveal={reveal} playback={playback} />
              </FittedGameTable>
              {hosted ? <TableExitContext.Consumer>{icons => icons}</TableExitContext.Consumer>
                : mode === 'room' ? t.seated && <TableExitIcons busy={busy} leave={() => setSheet('leave')}
                end={canEnd ? () => setSheet('end') : undefined} />
                : (mode === 'practice' || !t.finished) && <TableExitIcons practice={mode === 'practice'} busy={busy} leave={close} />}
            </View>
            {active && t.seated && !reveal && (
              <Hand scoreOpacity={scoreOpacity} key={key} open={tray.open} onToggle={tray.toggle} me={me} table={t} busy={busy} submit={(card) => void send('bid', card)} />
            )}
          </View>
          {t.finished && !playing && (
            <Text style={{ textAlign: 'center', fontFamily: fonts.medium, color: c.accent, padding: 6 }}>
              {ui(winners.length > 1 ? 'hatterika.shared' : 'hatterika.winners', {
                names: winners.join(', '),
              })}
              {mode === 'room' && t.ledger_amount != null &&
                ' · ' + ui('hatterika.ledgerChange', { amount: signed(t.ledger_amount) })}
            </Text>
          )}
          {!playing && (!active || !t.seated) && (!waiting || removeBot) && (
            <View style={[row, { padding: 8, backgroundColor: c.surface }]}>
              {mode === 'public' ? (
                <Button primary disabled={busy} label={ui('rooms.back_to_public_play')} onPress={close} />
              ) : !t.seated ? (
                active || t.players.length === 5 ? (
                  <Text style={{ color: c.text }}>{ui('hatterika.unavailable')}</Text>
                ) : (
                  <Button
                    primary
                    disabled={busy}
                    label={ui('hatterika.join')}
                    onPress={() => void send('join')}
                  />
                )
              ) : t.host ? (
                <>
                  {mode === 'practice' && t.players.length < 5 && (
                    <Button disabled={busy} label={ui('hatterika.add')} onPress={() => void send('bot')} />
                  )}
                  {removeBot && (
                    <Button
                      disabled={busy}
                      label={ui('hatterika.remove')}
                      onPress={() => void send('remove_bot')}
                    />
                  )}
                  {!waiting && (
                    <Button
                      primary
                      disabled={busy || t.players.length < 2}
                      label={ui(t.finished ? 'hatterika.again' : 'hatterika.start')}
                      onPress={() => void send('start')}
                    />
                  )}
                </>
              ) : (
                <Text style={{ color: c.text }}>{ui('hatterika.wait')}</Text>
              )}
            </View>
          )}
          {mode === 'room' && t.seated && !t.released && !active && !playing && <WaitingHandArea />}
          {(sheet === 'game' || sheet === 'table') && (
            <Summary table={t} me={me} totals={sheet === 'table'} close={dismiss} />
          )}
          {mode === 'room' && t.seated && (sheet === 'leave' || (sheet === 'end' && canEnd)) && (
            <ExitDialog busy={busy} onClose={dismiss}
              title={ui(sheet === 'end' ? 'rooms.end_this_game' : 'hatterika.leave')}
              detail={ui(active ? 'hatterika.abandon' : sheet === 'end' ? 'hatterika.endWaiting' : 'rooms.leave_detail')}
              confirm={sheet === 'end' ? ui('common.action_everyone', { action: ui('hatterika.end') }) : ui('hatterika.leave')}
              onConfirm={async () => {
                if (await send(sheet)) {
                  dismiss();
                  if (!hosted && (sheet === 'leave' || !active)) close();
                }
              }}
            />
          )}
        </>
      )}
    </View>
  );
}
