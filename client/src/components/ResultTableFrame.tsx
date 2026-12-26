import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { radii, useTheme } from '../theme';

export function ResultTableFrame({ children, compact, testID, onLayout }: {
  children: ReactNode;
  compact?: boolean;
  testID: string;
  onLayout?: ViewProps['onLayout'];
}) {
  const { colors } = useTheme();
  return <View testID={testID} onLayout={onLayout} style={{
    backgroundColor: colors.surface, padding: 1, borderRadius: radii.large, overflow: 'hidden',
  }}>
    {children}
    <View pointerEvents="none" accessible={false} testID="result-table-outline" style={[
      StyleSheet.absoluteFill,
      { borderWidth: 1, borderRadius: radii.large, borderColor: compact ? colors.borderSubtle : colors.tableTrim },
    ]} />
  </View>;
}
