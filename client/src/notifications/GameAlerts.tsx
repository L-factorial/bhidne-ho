import {View} from 'react-native';
import {AppText as Text} from '../components/AppText';
import {ui} from '../i18n/copy';
import {fonts, radii, useTheme} from '../theme';

export function GameAlertSettings() {
  const {colors: c} = useTheme();
  return <View style={{gap: 8, padding: 14, borderWidth: 1, borderRadius: radii.medium, borderColor: c.border}}>
    <Text accessibilityRole="header" style={{color: c.text, fontFamily: fonts.medium}}>{ui('rooms.game_alerts')}</Text>
    <Text style={{color: c.textMuted}}>{ui('rooms.game_alerts_help')}</Text>
  </View>;
}
