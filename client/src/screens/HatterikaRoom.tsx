import { useLayoutEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GameModalRoot, GameModalContent } from '../components/GameModal';
import { AppText as Text } from '../components/AppText';
import { GameTableHeader } from '../components/GameTableHeader';
import { RulesSheet } from '../components/GameRules';
import { RoomSheet } from '../components/RoomSheet';
import { ActivityLine } from '../components/ActivityLine';
import { fonts, ThemeContext, useTheme } from '../theme';
import { useTableTheme } from '../TableThemeProvider';
import { ui } from '../i18n/copy';
import { useUiLanguage } from '../i18n/useUiLanguage';
import type { Session, Room } from '../multiplayer/session';
import { useRoundPlayback } from '../hatterika/roundPlayback';
import { RoomSocial } from '../hatterika/RoomSocial';
import { useGame } from '../hatterika/table';
import { Button, Board, Hand, Summary, name } from '../hatterika/Board';

type Props = { room: Room; session: Session };
export function HatterikaRoom({ room, session }: Props) {
  useUiLanguage();
  const [open, setOpen] = useState(false);
  const { colors: c } = useTheme(),
    { theme } = useTableTheme();
  const close = () => setOpen(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        testID="hatterika-open"
        onPress={() => setOpen(true)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: c.surface,
          borderRadius: 12,
          padding: 12,
          gap: 10,
          borderWidth: 1,
          borderColor: c.borderSubtle,
        }}
      >
        <Ionicons name="albums-outline" size={24} color={c.accent} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontFamily: fonts.medium }}>{ui('hatterika.title')}</Text>
          <Text style={{ color: c.textMuted, fontSize: 12 }}>{ui('hatterika.seats')}</Text>
        </View>
        <Ionicons name="chevron-forward" color={c.text} size={18} />
      </Pressable>
      <GameModalRoot visible={open} onRequestClose={close}>
        {open && (
          <ThemeContext.Provider value={theme}>
            <Game session={session} room={room} close={close} />
          </ThemeContext.Provider>
        )}
      </GameModalRoot>
    </>
  );
}

function Game({ room, session, close }: Props & { close: () => void }) {
  const game = useGame(room.room_id, session);
  const content = <HatterikaGame {...game} mode="room" me={session.user_id} path={room.name} close={close} />;
  const t = game.table;
  if (!t?.match || !t.seated) return <GameModalContent>{content}</GameModalContent>;
  return (
    <RoomSocial key={t.match} table={t} session={session} room={room.room_id} connected={game.error !== 'refresh'}>
      {content}
    </RoomSocial>
  );
}

export function HatterikaGame({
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
  const playback = useRoundPlayback(t);
  const playing = !!playback;
  useLayoutEffect(() => {
    if (playing) setSheet((current) => (current === 'game' || current === 'table' ? undefined : current));
  }, [playing]);

  const active = !!t?.match && !t.finished;
  const key = t?.match + '-' + t?.rounds.length;
  const reveal = t && (playing || t.finished) ? t.rounds[t.rounds.length - 1] : undefined;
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
      style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: c.background }}
    >
      {active && !playing && children}
      <GameTableHeader
        title={ui('hatterika.title')}
        path={path}
        practice={mode === 'practice'}
        publicPlay={mode === 'public'}
        finished={t?.finished}
        game="hatterika"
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
                {t.host && active && (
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
            ['hatterika.winning', 'hatterika.winningHelp'],
          ]}
        />
      )}
      {error && (
        <Text accessibilityRole="alert" style={{ color: c.danger, textAlign: 'center' }}>
          {mode === 'public' ? error : ui(error === 'refresh' ? 'hatterika.refresh' : 'hatterika.changed')}
        </Text>
      )}
      {!t ? (
        <ActivityLine />
      ) : (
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
            <ScrollView
              contentContainerStyle={{ flexGrow: 1, paddingBottom: active && t.seated && !reveal ? 72 : 0 }}
            >
              <View style={{ minHeight: 440, flex: 1 }}>
                <Board table={t} me={me} reveal={reveal} playback={playback} />
              </View>
            </ScrollView>
            {active && t.seated && !reveal && (
              <Hand key={key} me={me} table={t} busy={busy} submit={(card) => void send('bid', card)} />
            )}
          </View>
          {t.finished && !playing && (
            <Text style={{ textAlign: 'center', fontFamily: fonts.medium, color: c.accent, padding: 6 }}>
              {ui(winners.length > 1 ? 'hatterika.shared' : 'hatterika.winners', {
                names: winners.join(', '),
              })}
            </Text>
          )}
          {!playing && (!active || !t.seated) && (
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
                  {t.players.length < 5 && (
                    <Button disabled={busy} label={ui('hatterika.add')} onPress={() => void send('bot')} />
                  )}
                  {(mode !== 'practice' || t.players.length > 2) && t.players.some((p) => p.bot) && (
                    <Button
                      disabled={busy}
                      label={ui('hatterika.remove')}
                      onPress={() => void send('remove_bot')}
                    />
                  )}
                  <Button
                    primary
                    disabled={busy || t.players.length < 2}
                    label={ui(t.finished ? 'hatterika.again' : 'hatterika.start')}
                    onPress={() => void send('start')}
                  />
                </>
              ) : (
                <Text style={{ color: c.text }}>{ui('hatterika.wait')}</Text>
              )}
            </View>
          )}
          {(sheet === 'game' || sheet === 'table') && (
            <Summary table={t} me={me} totals={sheet === 'table'} close={dismiss} />
          )}
          {(sheet === 'leave' || sheet === 'end') && (
            <RoomSheet
              visible
              title={ui(sheet === 'end' ? 'hatterika.end' : 'hatterika.leave')}
              onClose={dismiss}
            >
              {active && <Text style={{ color: c.text }}>{ui('hatterika.abandon')}</Text>}
              <Button
                primary
                disabled={busy}
                label={ui(sheet === 'end' ? 'hatterika.end' : 'hatterika.leave')}
                onPress={async () => {
                  if (await send(sheet)) {
                    dismiss();
                    if (sheet === 'leave') close();
                  }
                }}
              />
              <Button label={ui('common.cancel')} onPress={dismiss} />
            </RoomSheet>
          )}
        </>
      )}
    </View>
  );
}
