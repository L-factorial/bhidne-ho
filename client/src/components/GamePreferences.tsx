import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useCardTheme } from '../CardThemeProvider';
import { useTableTheme } from '../TableThemeProvider';
import { cardThemeCatalog } from '../cardThemeCatalog';
import { ui, uiLabel } from '../i18n/copy';
import { useLanguage } from '../i18n/LanguageProvider';
import { fonts, radii, useTheme } from '../theme';
import { AppText as Text } from './AppText';
import { CardThemePicker } from './CardThemePicker';
import { LanguageChoices } from './LanguageToggle';
import { RoomSheet } from './RoomSheet';
import { TableThemePicker } from './TableThemePicker';

export type GamePreference = 'theme' | 'cards' | 'language';

export function GamePreferences({ open }: { open: (choice: GamePreference) => void }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { theme } = useTableTheme();
  const { id } = useCardTheme();
  const { language } = useLanguage();
  const rows = [
    [
      'theme',
      'color-palette-outline',
      ui('common.theme'),
      ui('common.choose_theme'),
      uiLabel(theme.name, 'common'),
    ],
    [
      'cards',
      'albums-outline',
      ui('common.card_theme'),
      ui('common.choose_card_theme'),
      ui(cardThemeCatalog[id].nameKey),
    ],
    [
      'language',
      'language-outline',
      ui('common.language_label'),
      t('language.choose'),
      t(language === 'ne' ? 'language.nepali' : 'language.english'),
    ],
  ] as const;

  return (
    <View testID="game-preferences">
      <Text style={{ color: colors.textMuted, fontFamily: fonts.body, fontSize: 11, marginBottom: 4 }}>
        {ui('common.preferences')}
      </Text>
      {rows.map(([choice, icon, label, action, value]) => (
        <Pressable
          key={choice}
          testID={'game-preference-' + choice}
          accessibilityRole="button"
          accessibilityLabel={action}
          accessibilityValue={{ text: value }}
          onPress={() => open(choice)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 52,
            paddingVertical: 8,
            borderRadius: radii.medium,
            backgroundColor: pressed ? colors.surfaceRaised : 'transparent',
          })}
        >
          <Ionicons name={icon} size={20} color={colors.accent} />
          <Text style={{ color: colors.text, fontFamily: fonts.medium, flexShrink: 1 }}>{label}</Text>
          <Text
            numberOfLines={2}
            style={{
              color: colors.textMuted,
              fontFamily: fonts.body,
              fontSize: 13,
              flex: 1,
              textAlign: 'right',
            }}
          >
            {value}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        </Pressable>
      ))}
    </View>
  );
}

export function GamePreferenceSheet({ choice, close }: { choice: GamePreference; close: () => void }) {
  const { t } = useTranslation();
  const [title, closeLabel, testID] = {
    theme: [ui('common.choose_theme'), ui('common.close_themes'), 'app-theme-sheet'],
    cards: [ui('common.card_theme'), ui('common.close_card_themes'), 'game-card-theme-sheet'],
    language: [t('language.choose'), t('language.close'), 'language-menu'],
  }[choice];
  return (
    <RoomSheet
      visible
      presentation="dialog"
      title={title}
      closeLabel={closeLabel}
      testID={testID}
      onClose={close}
    >
      {choice === 'theme' && <TableThemePicker showTitle={false} />}
      {choice === 'cards' && <CardThemePicker />}
      {choice === 'language' && <LanguageChoices close={close} />}
    </RoomSheet>
  );
}
