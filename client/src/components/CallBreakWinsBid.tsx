import { Animated, View } from 'react-native';
import { fonts, useTheme } from '../theme';
import { AppText as Text } from './AppText';

export function CallBreakWinsBid({ wins, bid, opacity, playerId, table = false }: {
  wins: number; bid: number | null; opacity: Animated.Value; playerId?: number; table?: boolean;
}) {
  const { colors } = useTheme();
  const prefix = table ? 'table-current' : 'current';
  const text = { fontFamily: fonts.medium, fontSize: 13 };
  const scale = opacity.interpolate({ inputRange: [0, 1], outputRange: [.75, 1] });
  return <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
    <Animated.View testID={`${prefix}-win-${playerId}`} style={{ opacity, transform: [{ scale }] }}>
      <Text style={{ ...text, color: colors.gain, fontWeight: 'bold' }}>{wins}</Text>
    </Animated.View>
    <Text style={{ ...text, color: colors.textMuted }}> / </Text>
    <Text testID={`${prefix}-bid-${playerId}`} style={{ ...text, color: colors.warning }}>{bid ?? '—'}</Text>
  </View>;
}
