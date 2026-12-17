import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../components/AppText';
import { ui } from '../i18n/copy';
import { gameLabel } from '../i18n/display';
import { fonts, radii, useTheme } from '../theme';
import type { Invitation } from '../multiplayer/invitations';
import type { PracticeAlerts } from './alerts';

export function PracticeBanner({ feed, open }: { feed: PracticeAlerts; open: (target?: Invitation) => void }) {
  const item = useSyncExternalStore(feed.subscribe, feed.current, feed.current);
  const { colors: c } = useTheme(),
    insets = useSafeAreaInsets();
  const [, tick] = useState(0);
  const id = item?.id,
    kind = item?.kind;
  useEffect(() => {
    if (!id) return;
    if (kind === 'offer') {
      const timer = setInterval(() => tick((n) => n + 1), 500);
      return () => clearInterval(timer);
    }
    if (kind === 'chat' || kind === 'friend') {
      const timer = setTimeout(() => feed.dismiss(id), 5000);
      return () => clearTimeout(timer);
    }
  }, [feed, id, kind]);
  const seconds = item?.kind === 'offer' ? Math.max(0, Math.ceil((item.expires - Date.now()) / 1000)) : null;
  useEffect(() => {
    if (id && seconds === 0) feed.dismiss(id);
  }, [feed, id, seconds]);
  if (!item || seconds === 0) return null;
  const social = item.kind === 'chat' || item.kind === 'friend';
  const title =
    item.kind === 'offer'
      ? ui('rooms.practice_offer', { game: gameLabel(item.game), seconds })
      : item.kind === 'started'
      ? ui('rooms.practice_started', { game: item.game ? gameLabel(item.game) : ui('rooms.public_play') })
      : item.kind === 'invite'
      ? ui('social.player_invited_you_to_tablename', {
          player: item.from || ui('common.player'),
          tableName: item.name,
        })
      : ui(item.kind === 'chat' ? 'rooms.practice_chat' : 'rooms.practice_friend', { player: item.from });
  return (
    <View
      testID="practice-alert"
      style={{
        position: 'absolute',
        top: insets.top + 6,
        left: insets.left + 10,
        right: insets.right + 10,
        zIndex: 100,
        elevation: 10,
        alignItems: 'center',
      }}
      pointerEvents="box-none"
    >
      <View
        style={{
          width: '100%',
          maxWidth: 480,
          paddingHorizontal: 14,
          paddingVertical: 6,
          gap: 4,
          borderWidth: 1,
          borderColor: c.accent,
          borderRadius: radii.large,
          backgroundColor: c.surfaceRaised,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 }}>
          <Ionicons
            name={social ? 'notifications-outline' : 'game-controller-outline'}
            size={22}
            color={c.accent}
          />
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={2}
            style={{ flex: 1, fontFamily: fonts.medium, color: c.text, fontSize: 15 }}
          >
            {title}
          </Text>
          {social && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={ui('common.dismiss')}
              onPress={() => feed.dismiss(item.id)}
              style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="close" size={20} color={c.text} />
            </Pressable>
          )}
        </View>
        {!social && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable
              testID="practice-keep-playing"
              accessibilityRole="button"
              onPress={() => feed.dismiss(item.id)}
              style={{ flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
            >
              <Text style={{ color: c.text, fontFamily: fonts.medium, textAlign: 'center' }}>
                {ui('rooms.practice_keep')}
              </Text>
            </Pressable>
            <Pressable
              testID="practice-join"
              accessibilityRole="button"
              onPress={() => {
                if (feed.current()?.id !== item.id || (item.kind === 'offer' && item.expires <= Date.now()))
                  return;
                open(item.kind === 'invite' ? item.target : undefined);
              }}
              style={{
                minHeight: 44,
                minWidth: 90,
                justifyContent: 'center',
                alignItems: 'center',
                paddingHorizontal: 16,
                backgroundColor: c.primary,
                borderRadius: radii.medium,
              }}
            >
              <Text style={{ color: c.onPrimary, fontFamily: fonts.medium }}>{ui('rooms.join')}</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}
