import { SeatInvitePopover } from '../components/SeatInvitePopover';
import type { Session } from '../multiplayer/session';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, View, ScrollView } from 'react-native';
import { AppText as Text } from '../components/AppText';
import { FittedGameTable } from '../components/FittedGameTable';
import { TableSurface } from '../components/TableSurface';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { CardBack } from '../components/CardBack';
import { PlayerSocialEffect, useSocialHandAnchor, useTableSocial } from '../components/TableSocial';
import { HandAreaBar, HandAreaRow } from '../components/HandAreaBar';
import { HandAreaOutline } from '../components/HandAreaOutline';
import { RoomSheet } from '../components/RoomSheet';
import { RoundResultsTable } from '../components/RoundResultsTable';
import { fonts, useTheme } from '../theme';
import { ui } from '../i18n/copy';
import { tween, type Playback } from './roundPlayback';
import { calloutStart, cancelledBids, roundTiming } from './roundTiming';
import { signed, type Table, type Player, type Reveal } from './table';

export function Button({
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: primary ? c.coin : c.surfaceRaised,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
        borderRadius: 12,
        minHeight: 44,
        paddingHorizontal: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: primary ? c.coinBorder : c.border,
      })}
    >
      <Text style={{ fontFamily: fonts.medium, color: primary ? c.onCoin : c.text }}>{label}</Text>
    </Pressable>
  );
}

export function name(p: Player, me: string) {
  if (p.id === me) return ui('common.you');
  // Room and public bots have numeric seat labels. Practice bots have names.
  return p.bot && /^\d+$/.test(p.name) ? ui('hatterika.bot', { number: p.name }) : p.name;
}

function PlayerScore({ player, me, points, opacity, tray = false }: {
  player: Player;
  me: string;
  points: number;
  opacity: Animated.Value;
  tray?: boolean;
}) {
  const { colors: c } = useTheme();
  const color = points > 0 ? c.gain : points < 0 ? c.loss : c.warning;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', maxWidth: '100%', gap: 3 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, color: c.text, fontFamily: fonts.medium, fontSize: 13 }}>
        {name(player, me)}
      </Text>
      <Animated.Text
        testID={(tray ? 'hatterika-tray-points-' : 'hatterika-points-') + player.id}
        numberOfLines={1}
        style={{ opacity, color, flexShrink: 0, fontFamily: fonts.medium, fontSize: 14, fontVariant: ['tabular-nums'] }}
      >
        {signed(points)}
      </Animated.Text>
    </View>
  );
}

export function Summary({
  table: t,
  me,
  totals,
  close,
}: {
  table: Table;
  me: string;
  totals: boolean;
  close: () => void;
}) {
  const { colors: c } = useTheme();
  const game = ui('common.table_game_number', { number: t.games });
  const columns =
    totals && t.games ? [ui('hatterika.previous'), game, ui('hatterika.total')] : [ui('hatterika.points')];
  return (
    <RoomSheet
      visible
      title={ui(totals ? 'common.table_summary' : 'common.game_stats')}
      onClose={close}
      testID={totals ? 'table-summary' : 'game-summary'}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: c.text, fontFamily: fonts.medium }}>
          {ui(totals ? 'hatterika.games' : 'hatterika.rounds')}
        </Text>
        <Text style={{ color: c.accent }}>{totals ? t.games : t.rounds.length + ' / 15'}</Text>
      </View>
      <RoundResultsTable
        compact
        compactPlayerNames
        numericAlign="right"
        title=""
        columns={columns}
        columnWidth={columns.length === 3 ? 72 : undefined}
        rows={t.players.map((p) => ({
          id: p.id,
          name: name(p, me),
          avatarUrl: p.avatar ?? undefined,
          own: p.id === me,
          values: (totals ? (t.games ? [p.total - p.last, p.last, p.total] : [p.total]) : [p.points]).map(
            (amount) => ({ text: signed(amount), amount })
          ),
        }))}
      />
    </RoomSheet>
  );
}

const positions: Record<number, number[][]> = {
  1: [[50, 84]],
  2: [
    [50, 84],
    [50, 15],
  ],
  3: [
    [50, 84],
    [29, 18],
    [71, 18],
  ],
  4: [
    [50, 84],
    [16, 50],
    [50, 15],
    [84, 50],
  ],
  5: [
    [50, 84],
    [16, 51],
    [32, 16],
    [68, 16],
    [84, 51],
  ],
};

function BidSlot({
  player,
  bid,
  cancelled,
  highlight,
  me,
}: {
  player: Player;
  bid?: number;
  cancelled: boolean;
  highlight?: string;
  me: string;
}) {
  const { colors: c } = useTheme();
  const state = bid !== undefined ? 'revealed' : player.locked ? 'locked' : 'empty';
  const status =
    bid !== undefined ? String(bid) : ui(player.locked ? 'hatterika.locked' : 'hatterika.pending');
  return (
    <View
      testID={'hatterika-slot-' + state}
      accessible
      accessibilityLabel={name(player, me) + ', ' + status}
      style={{
        width: 40,
        height: 56,
        borderRadius: 7,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: highlight ? 3 : state === 'empty' ? 2 : 1,
        borderStyle: state === 'empty' ? 'dotted' : 'solid',
        borderColor: highlight ?? (state === 'empty' ? c.border : c.cardBorder),
        backgroundColor: bid !== undefined ? c.cardFace : 'transparent',
      }}
    >
      {bid !== undefined ? (
        <Text
          style={{
            fontSize: 21,
            fontFamily: fonts.editorial,
            color: cancelled ? c.cardRed : c.cardInk,
            textDecorationLine: cancelled ? 'line-through' : 'none',
          }}
        >
          {bid}
        </Text>
      ) : player.locked ? (
        <CardBack />
      ) : null}
    </View>
  );
}

function ScoringCard({ value, compact = false }: { value: number; compact?: boolean }) {
  const { colors: c } = useTheme();
  return (
    <View
      testID="hatterika-score-card"
      style={{
        width: compact ? 48 : 62,
        height: compact ? 60 : 85,
        borderRadius: 9,
        borderColor: c.tableTrim,
        borderWidth: 2,
        backgroundColor: c.cardFace,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: compact ? 22 : 28, color: value < 0 ? c.cardRed : c.cardInk, fontFamily: fonts.editorial }}>
        {signed(value)}
      </Text>
    </View>
  );
}

function RoundPrize({ card, total }: { card: number; total: number }) {
  const { colors: c } = useTheme();
  const carried = total - card;
  if (!carried) return <ScoringCard value={card} />;
  const color = total > 0 ? c.success : total < 0 ? c.danger : c.text;
  return (
    <View style={{ alignItems: 'center', gap: 3 }}>
      <View style={{ backgroundColor: c.surfaceRaised, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 }}>
        <Text testID="hatterika-carried" style={{ color: c.warning, fontFamily: fonts.medium }}>
          {ui('hatterika.carried', { points: signed(carried) })}
        </Text>
      </View>
      <ScoringCard value={card} compact />
      <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: color, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 }}>
        <Text testID="hatterika-total" style={{ color, fontFamily: fonts.medium, fontSize: 16 }}>
          {ui('hatterika.total')} {signed(total)}
        </Text>
      </View>
    </View>
  );
}

function BidFace({ card, chosen = false }: { card: number; chosen?: boolean }) {
  const { colors: c } = useTheme();
  return (
    <View
      style={{
        width: 44,
        height: 66,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c.cardFace,
        borderWidth: chosen ? 3 : 1,
        borderColor: chosen ? c.cardRed : c.cardBorder,
        borderRadius: 9,
      }}
    >
      <Text style={{ fontFamily: fonts.editorial, color: chosen ? c.cardRed : c.cardInk, fontSize: 21 }}>
        {card}
      </Text>
    </View>
  );
}

function bidRule(value: number) {
  return ui(value > 0 ? 'hatterika.high' : value < 0 ? 'hatterika.low' : 'hatterika.zero');
}

function BidHint({ value, onTable = false, compact = false }: { value: number; onTable?: boolean; compact?: boolean }) {
  const { colors: c } = useTheme();
  return (
    <>
      <Text
        style={{
          color: onTable ? c.text : c.accent,
          fontFamily: fonts.medium,
          fontSize: onTable ? 13 : 16,
          textAlign: 'center',
        }}
      >
        {bidRule(value)}
      </Text>
      {!compact && value !== 0 && (
        <Text style={{ color: c.textMuted, fontSize: 12, textAlign: 'center' }}>
          {ui('hatterika.clashes')}
        </Text>
      )}
    </>
  );
}

export type SeatInvitation = { session: Session; send: (recipient: string) => Promise<unknown> };

export function Board({
  exitActions,
  center,
  invite,
  busy,
  onPlayer,
  scoreOpacity,
  table: t,
  me,
  reveal,
  playback,
}: {
  exitActions: ReactNode;
  center?: ReactNode;
  invite?: SeatInvitation;
  busy?: boolean;
  onPlayer?: (player: Player) => void;
  table: Table;
  me: string;
  reveal?: Reveal;
  playback?: Playback;
  scoreOpacity: Animated.Value;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const social = useTableSocial();
  const { motion, stage } = playback ?? {};
  const decided = !stage || stage === 'decision' || stage === 'result';
  const landed = !stage || stage === 'result';
  const { colors: c } = useTheme();
  const start = Math.max(
    t.players.findIndex((p) => p.id === me),
    0
  );
  const players = t.players.slice(start).concat(t.players.slice(0, start));
  // The live table may already hold the next draw during the reveal.
  const card = reveal?.card ?? t.card;
  const value = reveal?.value ?? (card ?? 0) + t.carry;
  const recipient = players.find((p) => p.id === reveal?.recipient);
  const outcomeColor = value > 0 ? c.success : c.danger;
  const rule = bidRule(value);
  const duplicates = cancelledBids(reveal);
  const timing = roundTiming(reveal);
  const note = !decided
    ? rule
    : recipient
    ? name(recipient, me) + ' ' + signed(value)
    : !value
    ? ui('hatterika.zero')
    : reveal
    ? t.finished
      ? ui('hatterika.discard')
      : ui('hatterika.carry', { points: signed(value) })
    : rule;
  const text = { fontFamily: fonts.medium, color: c.text, fontSize: 13, textAlign: 'center' as const };
  const message =
    stage === 'backs' || stage === 'faces'
      ? ui('hatterika.revealing')
      : stage === 'callout'
      ? ui('hatterika.callout')
      : stage === 'clashes' && duplicates.size
      ? ui('hatterika.clash') + ' · ' + [...duplicates].join(', ')
      : !decided
      ? rule
      : recipient
      ? ui(value > 0 ? 'hatterika.gain' : 'hatterika.loss', {
          name: name(recipient, me),
          amount: Math.abs(value),
        })
      : !value
      ? ui('hatterika.no_score')
      : t.finished
      ? ui('hatterika.discarded')
      : ui('hatterika.all_clash') + ' · ' + note;
  const layout = positions[invite ? 5 : players.length];
  const nodes = useRef(new Map<number, View>()).current;
  const [invitePosition, setInvitePosition] = useState<number | null>(null);
  const canInvite = !!invite && invitePosition !== null && invitePosition > players.length;
  useEffect(() => {
    if (!canInvite) setInvitePosition(null);
  }, [canInvite]);
  function registerSeat(position: number, node: View | null) {
    if (node) nodes.set(position, node);
    else nodes.delete(position);
  }
  const [targetX, targetY] = recipient ? layout[players.indexOf(recipient)] : [50, 50];
  const dx = (targetX / 100 - 0.5) * size.width;
  const dy = (targetY / 100 - 0.5) * size.height;
  // The motion is purely presentational. The server alone picks the recipient.
  const flight =
    motion && recipient
      ? {
          opacity: tween(motion, [timing.land - 160, timing.land], [1, 0]),
          transform: [
            { translateX: tween(motion, [timing.fly, timing.fly + 450, timing.land], [0, dx * 0.55, dx]) },
            {
              translateY: tween(motion, [timing.fly, timing.fly + 450, timing.land], [0, dy * 0.55 - 28, dy]),
            },
            { scale: tween(motion, [timing.decide, timing.fly, timing.land], [1, 1.1, 0.42]) },
          ],
        }
      : undefined;
  const surface = (
      <View
        testID="hatterika-board"
        onLayout={({
          nativeEvent: {
            layout: { width, height },
          },
        }) => setSize({ width, height })}
        style={{
          width: '100%',
          flex: 1,
          minHeight: 440,
          maxWidth: 620,
          alignSelf: 'center',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <TableSurface game="hatterika" />
        {invite && layout.slice(players.length).map(([x, y], index) => {
          const position = players.length + index + 1;
          return (
            <Pressable key={position} ref={node => registerSeat(position, node)} collapsable={false} testID={`invite-seat-${position}`} accessibilityRole="button"
              accessibilityLabel={ui('rooms.invite_players')} disabled={busy} onPress={() => setInvitePosition(position)}
              style={({ pressed }) => ({
                position: 'absolute', left: `${x - 14}%`, top: `${y}%`, marginTop: -36,
                width: '28%', height: 72, alignItems: 'center', justifyContent: 'center',
                gap: 4, opacity: busy || pressed ? 0.6 : 1,
              })}>
              <View style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1,
                borderStyle: 'dashed', borderColor: c.onTableHeader, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: c.onTableHeader, fontSize: 24 }}>+</Text>
              </View>
              <Text style={[text, { color: c.onTableHeader }]}>{ui('rooms.invite')}</Text>
            </Pressable>
          );
        })}
        {players.map((p, i) => {
          const [x, y] = layout[i];
          const bid = stage === 'backs' ? undefined : reveal?.bids[p.id];
          const cancelled = bid !== undefined && stage !== 'faces' && duplicates.has(bid);
          const receives = p === recipient && decided;
          const points = p === recipient && !landed ? p.points - value : p.points;
          const pulse =
            motion && receives
              ? tween(
                  motion,
                  [
                    timing.decide,
                    timing.decide + 300,
                    timing.fly,
                    timing.land,
                    timing.land + 250,
                    timing.end,
                  ],
                  [1, 1.15, 1, 1, 1.15, 1]
                )
              : 1;
          // Place the slot on the edge of each seat facing the scoring card.
          const seat = t.players.indexOf(p) + 1;
          const side = x === 16 || x === 84;
          const hasSlot = t.card !== null || !!reveal;
          const horizontal = side && hasSlot;
          return (
            <View
              key={p.id}
              style={{
                position: 'absolute',
                left: horizontal ? (x < 50 ? '1%' : '65%') : `${x - 14}%`,
                width: horizontal ? '34%' : '28%',
                top: `${y - 12}%`,
                height: '24%',
                flexDirection: horizontal
                  ? x < 50
                    ? 'row'
                    : 'row-reverse'
                  : i === 0
                  ? 'column-reverse'
                  : 'column',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <View
                ref={node => {
                  registerSeat(i + 1, node);
                  social?.registerSeat(seat, node);
                }}
                collapsable={false}
                style={{ alignItems: 'center', gap: 3, maxWidth: '100%', ...(horizontal ? { flex: 1 } : {}) }}
              >
                {social && <PlayerSocialEffect playerId={seat} />}
                <Animated.View
                  style={{
                    borderRadius: 30,
                    borderWidth: 2,
                    transform: [{ scale: pulse }],
                    borderColor: receives ? outcomeColor : p.id === me ? c.accent : c.borderSubtle,
                    ...(receives ? { boxShadow: '0 0 12px ' + outcomeColor } : {}),
                  }}
                >
                  {onPlayer && !p.bot && p.id !== me ?
                    <Pressable accessibilityRole="button" accessibilityLabel={ui('common.player_profile')+' · '+p.name}
                      hitSlop={5} onPress={() => onPlayer(p)}>
                      <PlayerAvatar size={36} uri={p.avatar ?? undefined} />
                    </Pressable> : <PlayerAvatar size={36} uri={p.avatar ?? undefined} />}
                </Animated.View>
                <View
                  style={{
                    flexDirection: 'row',
                    backgroundColor: c.surface,
                    borderRadius: 7,
                    paddingHorizontal: 5,
                    paddingVertical: 2,
                    gap: 4,
                  }}
                >
                  <PlayerScore player={p} me={me} points={points} opacity={scoreOpacity} />
                </View>
              </View>
              {hasSlot && (
                <Animated.View
                  testID={cancelled ? 'hatterika-cancelled' : receives ? 'hatterika-deciding-bid' : undefined}
                  style={{
                    opacity: cancelled ? 0.6 : 1,
                    transform: motion
                      ? [
                          { scaleX: tween(motion, [100, timing.flip, timing.flip + 350], [1, 0.02, 1]) },
                          {
                            translateX: cancelled
                              ? tween(
                                  motion,
                                  [
                                    timing.cancel,
                                    timing.cancel + 90,
                                    timing.cancel + 180,
                                    timing.cancel + 270,
                                  ],
                                  [0, -4, 4, 0]
                                )
                              : 0,
                          },
                          { scale: pulse },
                        ]
                      : [],
                  }}
                >
                  <BidSlot
                    player={stage === 'backs' ? { ...p, locked: true } : p}
                    me={me}
                    bid={bid}
                    cancelled={cancelled}
                    highlight={receives ? outcomeColor : undefined}
                  />
                </Animated.View>
              )}
            </View>
          );
        })}
        {card !== null ? (
          <View style={{ width: '68%', alignItems: 'center' }}>
            {/* Keep the scoring card centered regardless of the number of lines in either label. */}
            <View style={{ position: 'absolute', bottom: '100%', paddingBottom: 4 }}>
              <Text style={text}>{ui('hatterika.round', { number: t.rounds.length + (reveal ? 0 : 1) })}</Text>
            </View>
            {/* Unmount the native flight transform before showing the next round's card. */}
            {flight ? (
              <Animated.View testID="hatterika-flight" style={flight}>
                <RoundPrize card={card} total={value} />
              </Animated.View>
            ) : (
              <RoundPrize card={card} total={value} />
            )}
            {stage === 'result' && recipient && motion && (
              <View
                style={{
                  position: 'absolute',
                  top: 32,
                  height: 62,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontFamily: fonts.editorial, fontSize: 30, color: outcomeColor }}>
                  {signed(value)}
                </Text>
              </View>
            )}
            <View style={{ position: 'absolute', top: '100%', width: '100%', paddingTop: 5, gap: 2 }}>
              {!reveal || !decided ? (
                <BidHint value={value} onTable compact={card !== value && size.height < 560} />
              ) : (
                <Text style={text} numberOfLines={2}>
                  {note}
                </Text>
              )}
            </View>
          </View>
        ) : center ?? (
          <Text style={[text, { maxWidth: '40%' }]}>{ui('hatterika.seats')}</Text>
        )}
      </View>
  );
  return (
    <>
      <View style={{ flex: 1, minHeight: 0 }}>
        <FittedGameTable testID="hatterika-play-viewport">{surface}</FittedGameTable>
        {exitActions}
      </View>
      {canInvite && <SeatInvitePopover session={invite.session} position={invitePosition} nodes={nodes}
        onClose={() => setInvitePosition(null)}
        onInvite={async recipient => {
          await invite.send(recipient);
          setInvitePosition(null);
        }} />}
      {playback && (
        <View
          testID={'hatterika-round-' + stage}
          style={{ borderTopWidth: 1, borderColor: c.tableTrim }}
        >
          <HandAreaRow minHeight={71}>
            <Animated.View
              style={[{ flex: 1, padding: 6 },
                stage === 'callout' && motion
                  ? {
                      transform: [
                        {
                          scale: tween(
                            motion,
                            [calloutStart, calloutStart + 200, calloutStart + 350],
                            [0.8, 1.1, 1]
                          ),
                        },
                      ],
                    }
                  : undefined
              ]}
            >
              <Text
                accessibilityLiveRegion="polite"
                style={{
                  fontFamily: fonts.medium,
                  color: decided && recipient ? outcomeColor : c.onTableHeader,
                  textAlign: 'center',
                  ...(stage === 'callout' && { fontFamily: fonts.editorial, fontSize: 28, color: c.accent }),
                }}
              >
                {message}
              </Text>
            </Animated.View>
          </HandAreaRow>
        </View>
      )}
    </>
  );
}

export function Hand({
  scoreOpacity,
  table: t,
  busy,
  me,
  submit,
  open,
  onToggle,
}: {
  scoreOpacity: Animated.Value;
  open: boolean;
  onToggle: () => void;
  table: Table;
  busy: boolean;
  me: string;
  submit: (card: number) => void;
}) {
  const [selected, select] = useState<number>();
  const { colors: c } = useTheme();
  const locked = t.bid !== null;
  const ownBid = t.bid ?? selected;
  const net = (t.card ?? 0) + t.carry;
  const anchor = useSocialHandAnchor();
  return (
    <View
      {...anchor}
      testID="hatterika-hand-dock"
      style={{
        position: 'absolute',
        bottom: 0,
        width: '100%',
        maxHeight: '100%',
        backgroundColor: c.surface,
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        overflow: 'hidden',
        padding: 2,
      }}
    >
      <HandAreaBar
        open={open}
        onToggle={onToggle}
        idleLabel={ui('hatterika.waiting')}
        cue={
          locked
            ? null
            : {
                key: `hatterika:${t.match}:${t.rounds.length + 1}`,
                title: 'common.attention_turn',
                detail: 'hatterika.choose',
                required: true,
                opportunities: [],
              }
        }
      />
      {open && (
        <ScrollView testID="hatterika-tray" contentContainerStyle={{ padding: 10, gap: 14 }}>
          <View style={{ flexDirection: 'row' }}>
            {t.players.map((p) => (
              <View key={p.id} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                <PlayerScore player={p} me={me} points={p.points} opacity={scoreOpacity} tray />
                <View
                  testID={p.locked ? 'hatterika-tray-back' : 'hatterika-tray-empty'}
                  style={{
                    width: 44,
                    height: 66,
                    borderWidth: p.locked ? 1 : 2,
                    borderStyle: p.locked ? 'solid' : 'dotted',
                    borderRadius: 9,
                    borderColor: c.border,
                    overflow: 'hidden',
                  }}
                >
                  {p.locked && <CardBack />}
                </View>
              </View>
            ))}
          </View>
          {t.card !== null && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                backgroundColor: c.surfaceRaised,
                borderRadius: 12,
                padding: 8,
              }}
            >
              <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                <Text style={{ color: c.text, fontFamily: fonts.medium, textAlign: 'center' }}>
                  {ui('hatterika.round', { number: t.rounds.length + 1 })}
                </Text>
              </View>
              <RoundPrize card={t.card} total={net} />
              <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                <BidHint value={net} />
              </View>
            </View>
          )}
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'center',
              flexWrap: 'wrap',
              gap: 5,
              paddingVertical: 9,
            }}
          >
            {t.hand.map((card) => {
              const chosen = card === ownBid;
              return (
                <Pressable
                  key={card}
                  testID={'hatterika-card-' + card}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chosen, disabled: locked || busy }}
                  disabled={locked || busy}
                  onPress={() => select(card)}
                  style={{ transform: [{ translateY: chosen ? -6 : 0 }] }}
                >
                  <BidFace card={card} chosen={chosen} />
                </Pressable>
              );
            })}
          </View>
          <Button
            primary
            disabled={!selected || locked || busy}
            label={
              locked
                ? ui('hatterika.locked')
                : selected
                ? ui('hatterika.lock', { card: selected })
                : ui('hatterika.choose')
            }
            onPress={() => {
              if (selected) submit(selected);
            }}
          />
        </ScrollView>
      )}
      <HandAreaOutline borderWidth={2} />
    </View>
  );
}
