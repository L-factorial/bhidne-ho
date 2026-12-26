import { Ionicons } from '@expo/vector-icons';
import type { RoomSnapshot } from '../screens/LiveGameTable';
import { createContext, type ReactNode, useState } from 'react';
import { Pressable, View } from 'react-native';
import { ui } from '../i18n/copy';
import { fonts, radii, useTheme, visualStates } from '../theme';
import { AppText as Text } from './AppText';
import { RoomSheet } from './RoomSheet';

export const TableExitContext = createContext<ReactNode>(null);

export function TableExitIcons({ leave, end, busy, practice, pause }: {
  leave?: () => void; end?: () => void; busy?: boolean; practice?: boolean; pause?: boolean;
}) {
  const { colors: c } = useTheme();
  if (!leave && !end) return null;
  const action = (onPress: () => void, destructive: boolean) => {
    const color = destructive ? c.danger : c.accent;
    const label = ui(destructive ? 'rooms.end_short' : practice ? 'rooms.practice_exit_short'
      : pause ? 'rooms.step_away' : 'common.leave');
    return <Pressable testID={destructive ? 'table-end' : 'table-leave'} accessibilityRole="button"
      accessibilityLabel={label} disabled={busy} accessibilityState={{ disabled: !!busy }} onPress={onPress}
      style={({ pressed }) => ({
        position: 'absolute', bottom: 0, ...(destructive ? { right: 2 } : { left: 2 }),
        width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
        opacity: busy ? visualStates.disabledOpacity : pressed ? 0.65 : 1,
      })}>
      <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
        backgroundColor: destructive ? c.dangerSurface : c.surface, borderWidth: 1, borderColor: destructive ? c.danger : c.border }}>
        <Ionicons name={destructive ? 'stop-circle' : pause ? 'pause-circle-outline' : 'exit-outline'} size={21} color={color} />
      </View>
    </Pressable>;
  };
  return <View pointerEvents="box-none" style={{ position: 'absolute', bottom: 12, left: 0, right: 0, height: 44, zIndex: 10 }}>
    {leave && action(leave, false)}
    {end && action(end, true)}
  </View>;
}

export function ExitDialog({ title, detail, confirm, busy, onClose, onConfirm, cancel = ui('common.cancel') }: {
  title: string; detail: string; confirm: string; busy: boolean; onClose: () => void; onConfirm: () => void; cancel?: string;
}) {
  const { colors: c } = useTheme();
  return <RoomSheet visible presentation="dialog" title={title} closeLabel={ui('common.close_room_panel')} onClose={onClose}>
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="alert" style={{ color: c.text, fontFamily: fonts.body, lineHeight: 21 }}>{detail}</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
        {[cancel, confirm].map((label, index) => <Pressable key={label} accessibilityRole="button"
          disabled={!!index && busy} onPress={index ? onConfirm : onClose}
          style={{ minHeight: 44, maxWidth: '100%', paddingHorizontal: 12, justifyContent: 'center',
            borderWidth: 1, borderRadius: radii.medium, borderColor: index ? c.danger : c.border,
            backgroundColor: index ? c.dangerSurface : c.surfaceRaised, opacity: index && busy ? visualStates.disabledOpacity : 1 }}>
          <Text style={{ color: index ? c.danger : c.text, fontFamily: fonts.medium }}>{label}</Text>
        </Pressable>)}
      </View>
    </View>
  </RoomSheet>;
}

export function RoomExitIcons({ snapshot, busy, act }: {
  snapshot: RoomSnapshot; busy: boolean; act: (command: string) => void;
}) {
  const seat = snapshot.table?.current_user;
  const command = seat?.can_leave_seat ? 'leave-seat' : seat?.can_pause_match ? 'pause-seat'
    : seat?.can_abandon_match ? 'abandon' : snapshot.your_player_id ? 'leave' : undefined;
  const folds = command === 'leave' && snapshot.status === 'playing' && snapshot.game_type !== 'callbreak';
  const pause = command === 'pause-seat';
  const table = snapshot.game_type === 'flush' || snapshot.status === 'finished';
  const detail = ui(pause ? 'rooms.step_away_detail' : command === 'abandon'
    ? (snapshot.game_type === 'hatterika' ? 'hatterika.abandon' : 'rooms.abandon_help') : folds ? 'rooms.fold_leave_detail' : 'rooms.leave_detail');
  if (snapshot.status === 'ended' || snapshot.status === 'empty') return null;
  return <ConfirmedExitIcons key={snapshot.match_id + '-' + command + '-' + table} busy={busy} table={table}
    leave={command ? () => act(command) : undefined} end={snapshot.is_creator ? () => act('end') : undefined}
    pause={pause} detail={detail} />;
}

function ConfirmedExitIcons({ busy, leave, end, table, pause, detail }: {
  busy: boolean; leave?: () => void; end?: () => void; table: boolean; pause: boolean; detail: string;
}) {
  const [pending, setPending] = useState<'leave' | 'end'>();
  const close = () => setPending(undefined);
  const ending = pending === 'end';
  const command = ending ? end : leave;
  const label = ui(table ? 'rooms.end_table' : 'rooms.end_game');
  return <>
    <TableExitIcons busy={busy} pause={pause} leave={leave && (() => setPending('leave'))} end={end && (() => setPending('end'))} />
    {pending && command && <ExitDialog busy={busy} onClose={close} onConfirm={() => { close(); command(); }}
      cancel={ending ? ui('common.keep_playing') : ui('common.cancel')}
      title={ending ? ui(table ? 'rooms.end_this_table' : 'rooms.end_this_game') : ui(pause ? 'rooms.step_away' : 'rooms.leave_table')}
      detail={ending ? ui(table ? 'common.confirm_end_table_help' : 'common.confirm_end_game_help') : detail}
      confirm={ending ? ui('common.action_everyone', { action: label }) : ui(pause ? 'rooms.step_away' : 'rooms.leave_table')} />}
  </>;
}
