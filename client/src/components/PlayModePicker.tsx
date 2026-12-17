import {Ionicons} from '@expo/vector-icons';
import {useState} from 'react';
import {Pressable, View} from 'react-native';
import {ui} from '../i18n/copy';
import {fonts, radii, typography, useTheme} from '../theme';
import {AppText as Text} from './AppText';
import {EmptyTablesArtwork} from './GameArtwork';

function LobbyCardFan() {
  const [scale, setScale] = useState(0);
  return <View testID="lobby-card-fan" pointerEvents="none" style={{flexGrow: 1, minHeight: 70, maxHeight: 154, alignItems: 'center', justifyContent: 'center'}}
    onLayout={({nativeEvent: {layout}}) => setScale(Math.min(layout.width / 196, layout.height / 140))}>
    {scale >= 0.5 && <View style={{position: 'absolute', transform: [{scale}]}}>
      <EmptyTablesArtwork/>
    </View>}
  </View>;
}

export function PlayModePicker({onFind, onFriends}: {onFind: () => void; onFriends: () => void}) {
  const {colors: c} = useTheme();
  const [heights, setHeights] = useState<Record<string, number>>({});
  const padding = 16;
  const rowHeight = Math.max(52, ...Object.values(heights)) + 2 * (padding + 1);
  const card = {
    backgroundColor: c.surface, borderColor: c.tableTrim, borderWidth: 1,
    borderRadius: radii.large, padding, gap: 12, flexDirection: 'row' as const, alignItems: 'center' as const,
  };
  const title = {color: c.text, fontFamily: fonts.editorial, fontSize: 20};
  const detail = {color: c.textMuted, fontSize: 15};
  const modes = [
    {id: 'find-players', icon: 'globe-outline', label: ui('rooms.public_play'),
      description: ui('rooms.public_play_description'), onPress: onFind},
    {id: 'play-with-friends', icon: 'people-outline', label: ui('rooms.play_with_family'),
      description: ui('rooms.create_or_join'), onPress: onFriends},
  ] as const;
  return <View testID="play-modes" style={{width: '100%', maxWidth: 560, flexGrow: 1, justifyContent: 'center', alignSelf: 'center', paddingVertical: 20, gap: 16}}>
    <LobbyCardFan/>
    <Text testID="play-mode-heading" accessibilityRole="header" style={{...title, fontSize: typography.pageTitle, textAlign: 'center'}}>{ui('rooms.choose_play_mode')}</Text>
    {modes.map(mode => (
      <Pressable key={mode.id} testID={mode.id} accessibilityRole="button"
        accessibilityLabel={mode.label} accessibilityHint={mode.description} onPress={mode.onPress}
        style={({pressed}) => [card, {minHeight: rowHeight, opacity: pressed ? 0.8 : 1}]}>
        <Ionicons name={mode.icon} size={32} color={c.accent} accessible={false}/>
        <View style={{flex: 1, gap: 4}} onLayout={event => {
          const height = Math.ceil(event.nativeEvent.layout.height);
          setHeights(prev => prev[mode.id] === height ? prev : {...prev, [mode.id]: height});
        }}>
          <Text style={title}>{mode.label}</Text>
          <Text style={detail}>{mode.description}</Text>
        </View>
        <Ionicons name="chevron-forward" size={22} color={c.text} accessible={false}/>
      </Pressable>
    ))}
    <View testID="practice-bots" accessible aria-disabled={true} accessibilityRole="button" accessibilityState={{disabled: true}}
      style={[card, {borderColor: c.borderSubtle}]}>
      <Ionicons name="hardware-chip-outline" size={32} color={c.textMuted} accessible={false}/>
      <View style={{flex: 1, gap: 4}}>
        <Text style={{...title, color: c.textMuted}}>{ui('rooms.quick_play')}</Text>
        <Text style={detail}>{ui('rooms.bot_practice')}</Text>
      </View>
    </View>
  </View>;
}
