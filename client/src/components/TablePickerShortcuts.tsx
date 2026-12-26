import { View } from 'react-native';
import { ThemeAction } from './ThemeAction';
import { LanguageToggle } from './LanguageToggle';

export function TablePickerShortcuts() {
  return (
    <View pointerEvents="box-none" testID="table-picker-shortcuts" style={{
      position: 'absolute', top: 0, left: 4, right: 4,
      flexDirection: 'row', justifyContent: 'space-between', zIndex: 10,
    }}>
      <ThemeAction summary />
      <LanguageToggle summary />
    </View>
  );
}
