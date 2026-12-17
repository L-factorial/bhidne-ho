import { resultPlayerLabel } from '../multiplayer/resultPlayerLabel';
import {AppText as Text} from './AppText';
import { ui, uiLabel } from '../i18n/copy.ts';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { PlayerAvatar } from './PlayerAvatar';
import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {ScrollView, View} from 'react-native';
import { radii, fonts, useTheme } from '../theme';

export type ResultRow = { id: string; name: string; avatarUrl?: string; own?: boolean; winner?: boolean; values: { text: string; amount?: number }[] };

export function RoundResultsTable({ title = ui('flush.round_complete') + '!', subtitle, columns, rows, testID = 'round-results-table', icon = 'trophy-outline', playerHeading = ui("common.player"), compact = false, numericAlign = 'center', compactPlayerNames = false, columnWidth }: {
  columnWidth?: number;
  compactPlayerNames?: boolean;
  numericAlign?: 'center' | 'right';
  compact?: boolean; icon?: 'trophy-outline' | 'receipt-outline'; playerHeading?: string; title?: string; subtitle?: string; columns: string[]; rows: ResultRow[]; testID?: string;
}) {
  useUiLanguage();
  const { colors: c } = useTheme();
  const [width, setWidth] = useState(0);
  const cellWidth = columnWidth ?? (columns.length === 1 ? 88 : columns.length > 3 ? compactPlayerNames ? 56 : 48 : 58);
  const playerWidth = compactPlayerNames ? 116 : 132;
  return <View testID={testID} onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: compact ? c.borderSubtle : c.tableTrim, borderRadius: radii.large, overflow: 'hidden' }}>
    {(!!title || !!subtitle || !compact) && <View style={{ backgroundColor: compact ? c.surface : c.tableHeader, padding: compact ? 12 : 18, gap: 6, alignItems: compact ? 'flex-start' : 'center' }}>
      {!compact && <Ionicons name={icon} size={28} color={c.cardInnerBorder} accessible={false} />}
      <Text accessibilityRole="header" style={{ fontFamily: compact ? fonts.medium : fonts.editorial, fontSize: compact ? 20 : 30, textAlign: 'center', color: compact ? c.text : c.onTableHeader }}>{title}</Text>
      {!!subtitle && <Text style={{ fontFamily: fonts.body, fontSize: 13, textAlign: 'center', color: c.onTableHeader }}>{subtitle}</Text>}
    </View>}
    <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ width: Math.max(width - 2, playerWidth + columns.length * cellWidth) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.surfaceRaised, paddingVertical: 12 }}>
          <Text style={{ flex: 1, minWidth: playerWidth, paddingLeft: 12, color: c.textMuted, fontFamily: fonts.medium, fontSize: 12 }}>{playerHeading}</Text>
          {columns.map(column => <Text key={column} style={{ width: cellWidth, paddingRight: numericAlign === 'right' ? 8 : 0, textAlign: numericAlign, fontFamily: fonts.medium, fontSize: 11, color: c.textMuted }}>{uiLabel(column)}</Text>)}
        </View>
        {rows.map(row => <View key={row.id} testID={`result-player-${row.id}`} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 64, borderTopWidth: 1, borderColor: c.borderSubtle, backgroundColor: row.own ? c.resultOwnSurface : c.surface }}>
          <View style={{ flex: 1, minWidth: playerWidth, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <PlayerAvatar uri={row.avatarUrl} size={compactPlayerNames?28:34} />
            <View style={{ flex: 1, paddingVertical: 8 }}><Text accessibilityLabel={compactPlayerNames?`${row.name}${row.own?`, ${ui("common.you")}`:""}`:undefined} numberOfLines={compactPlayerNames?1:2} style={{ fontFamily: fonts.medium, color: c.text, fontSize: 12 }}>{compactPlayerNames?resultPlayerLabel(row.name,!!row.own,ui("common.you")):`${row.name}${row.own?` · ${ui("common.you")}`:""}`}</Text>
              {row.winner && <Text style={{ fontFamily: fonts.body, color: c.success, fontSize: 10 }}>{ui("marriage.winner")}</Text>}</View>
          </View>
          {row.values.map((value, index) => <Text key={index} testID={`result-value-${row.id}-${index}`} style={{ width: cellWidth, paddingLeft: 2, paddingRight: numericAlign === 'right' ? 8 : 2, textAlign: numericAlign, fontFamily: fonts.medium, fontSize: 13, fontVariant: ['tabular-nums'], color: value.amount === undefined || value.amount === 0 ? c.text : value.amount < 0 ? c.danger : c.success }}>{value.text}</Text>)}
        </View>)}
      </View>
    </ScrollView>
  </View>;
}
