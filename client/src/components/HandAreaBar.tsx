import { ui } from '../i18n/copy';
import { useEffect, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { HandTrayLabel } from './HandTrayLabel';
import { GameAttentionBanner } from './GameAttentionBanner';
import { TableSocialButton, useTableSocial } from './TableSocial';
import type { GameAttention } from '../notifications/gameAttention';
import { useTheme } from '../theme';

/** The hand header owns cues in both positions; cards and inner cues stay intact. */
export function HandAreaBar({ open, onToggle, count, cue = null, disabled = false, cardsTitle = false, compact = true, compactLabel, idleLabel }: {
  open: boolean; onToggle: () => void; count?: number; cue?: GameAttention|null; disabled?: boolean;
  idleLabel?:string; compactLabel?:string; compact?:boolean; cardsTitle?: boolean; attention?: boolean; instruction?: string;
}) {
  const { colors } = useTheme();
  return <HandAreaRow minHeight={compact ? 60 : 80}>
    <GameAttentionBanner compact={compact} compactLabel={compactLabel || (!cue ? idleLabel || (count === undefined ? ui("common.your_cards") : ui("common.your_cards_status", {status:count})) : undefined)} cardsTitle={cardsTitle} attention={cue} expanded={open} disabled={disabled} onPress={onToggle}
      idleContent={<HandTrayLabel count={count} label={idleLabel}/>} endControl={<Ionicons name={open?'chevron-down':'chevron-up'} size={20} color={colors.onTableHeader}/>}/>
  </HandAreaRow>;
}

export function HandAreaRow({ children, minHeight }: { children: ReactNode; minHeight: number }) {
  const { colors } = useTheme(), social = useTableSocial();
  const setHandCollapsed = social?.setHandCollapsed;
  useEffect(() => {
    setHandCollapsed?.(true);
    return () => setHandCollapsed?.(false);
  }, [setHandCollapsed]);
  return <View testID="hand-area-header" style={{flexDirection:'row',alignItems:'center',minHeight,backgroundColor:colors.tableHeader,alignSelf:'stretch'}}>
    <TableSocialButton kind="chat" />
    {children}
    <TableSocialButton kind="poke" />
  </View>;
}
