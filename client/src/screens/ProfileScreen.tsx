import {GameAlertSettings} from '../notifications/GameAlerts';
import {AppText as Text} from '../components/AppText';
import { LanguageToggle } from '../components/LanguageToggle';
import { ThemeAction } from '../components/ThemeAction';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import {PushSettings} from '../notifications/PushSettings';
import { PolicyLinks } from '../components/moderation/PublicPolicies';
import { CommunityRulesEntry } from '../components/moderation/CommunityRules';
import { ModerationEntry } from '../components/Moderation';
import { BlockedPlayers } from '../components/PlayerBlocking';
import { DeleteAccountLink } from './DeletionScreen';
import { RecoveryEmailSettings } from './RecoveryScreen';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { ui } from '../i18n/copy.ts';
import { radii, typography, gameControlFinish, fonts, useThemedStyles, type ThemeColors } from '../theme';
import { FormScrollView } from '../components/FormInput';
import { KeyboardFrame } from '../components/KeyboardFrame';
import { useContext, useEffect, useState } from 'react';
import { ProfileDismissal } from '../components/ProfileModal';
import { request } from '../multiplayer/api';
import { AppHeader } from '../components/AppHeader';
import { Ionicons } from '@expo/vector-icons';
import {Pressable, StyleSheet, View} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DisplayNameField } from '../components/DisplayNameField';
import type { Session } from '../multiplayer/session';
import type { usePlayerPhrases } from '../multiplayer/usePlayerPhrases';
import { SettingsTabs } from '../components/SettingsTabs';
import { AvatarPicker } from '../components/AvatarPicker';
import { PlayerAvatar } from '../components/PlayerAvatar';

export function ProfileScreen({ session, onBack, onSignOut }: {
  session: Session; personal: ReturnType<typeof usePlayerPhrases>; onBack: () => void; onSignOut?: () => void;
}) {
  useUiLanguage();
  const afterDismiss = useContext(ProfileDismissal);
  const styles = useThemedStyles(createStyles);
  const userId = session.user_id;
  const insets = useSafeAreaInsets();
  const [identity, setIdentity] = useState<{ user_id: string; display_name: string; username?: string | null; avatar_url?: string | null } | null>(null);
  const [identityError, setIdentityError] = useState('');
  const [tab, setTab] = useState<'account' | 'information' | 'notifications'>('account');
  useEffect(() => {
    const controller = new AbortController();
    setIdentity(null); setIdentityError('');
    void request<{ user_id: string; display_name: string; username?: string | null; avatar_url?: string | null }>('/auth/me', session, undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) setIdentity(value); })
      .catch(() => { if (!controller.signal.aborted) setIdentityError(ui("feedback.profile_load_help")); });
    return () => controller.abort();
  }, [userId, session.token]);
  return <KeyboardFrame><ThemeBackdrop /><FormScrollView testID="profile-screen" accessibilityViewIsModal style={styles.page} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{ padding: 20, paddingTop: Math.max(insets.top, 24), paddingBottom: Math.max(insets.bottom, 24) }}>
    <View style={styles.content}>
      <AppHeader title={ui("common.your_profile_title")} hideProfile inlineActions={<Pressable accessibilityRole="button" accessibilityLabel={ui("common.back_from_profile")} onPress={onBack} style={styles.back}><Ionicons name="arrow-back" size={22} color={styles.link.color} /></Pressable>} />
      <SettingsTabs selected={tab} onSelect={setTab} tabs={[
        {id:'account',label:ui('common.profile_account')}, {id:'information',label:ui('common.profile_information')},
        {id:'notifications',label:ui('common.profile_notifications')},
      ]} />
      {tab === 'account' && <><View testID="profile-identity" style={{ gap: 6, paddingVertical: 12 }}>
        <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
          <PlayerAvatar size={48} uri={identity?.avatar_url ?? undefined} />
          <Text accessibilityRole="header" style={[styles.title,{flex:1,minWidth:0}]}>{identity?.display_name || identity?.username || ui("common.account_label")}</Text>
        </View>
        {!!identityError && <Text accessibilityRole="alert" style={styles.description}>{identityError}</Text>}
      </View>
      <View testID="profile-preferences" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={styles.description}>{ui("common.theme")}</Text><ThemeAction /></View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={styles.description}>{ui("common.language_label")}</Text><LanguageToggle /></View>
      </View>
      <DisplayNameField showHelp={false} avatarControl={<AvatarPicker session={session} onSaved={avatar_url => setIdentity(current => current ? {...current,avatar_url} : current)} />} label={ui("common.display_name_label")} session={session} onSaved={display_name => setIdentity(current => current ? { ...current, display_name } : { user_id: userId, display_name })} />
      <RecoveryEmailSettings session={session} />
      {onSignOut && <Pressable accessibilityRole="button" onPress={() => afterDismiss(onSignOut)} style={styles.signOut}><Text style={styles.signOutText}>{ui("common.sign_out_label")}</Text></Pressable>}
      <View style={styles.deletion}><DeleteAccountLink /></View></>}
      {tab === 'information' && <><CommunityRulesEntry session={session} /><PolicyLinks includeCommunityRules={false} /><ModerationEntry session={session} /><BlockedPlayers session={session} /></>}
      {tab === 'notifications' && <><GameAlertSettings /><PushSettings /></>}
    </View>
  </FormScrollView></KeyboardFrame>;
}
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  page: { flex: 1 }, content: { width: '100%', maxWidth: 680, alignSelf: 'center', gap: 16 },
  title: { fontFamily: fonts.editorial, fontSize: typography.pageTitle, color: colors.text },
  back: { ...gameControlFinish(colors), minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  link: { fontFamily: fonts.medium, color: colors.accent, fontSize: 14 },
  signOut: { ...gameControlFinish(colors), minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: radii.medium, alignItems: 'center', justifyContent: 'center' }, signOutText: { fontFamily: fonts.medium, color: colors.textMuted, fontSize: 13 },
  deletion: {borderTopWidth:1,borderColor:colors.border,paddingTop:16,marginTop:12},
  description: { fontFamily: fonts.body, color: colors.text, fontSize: 13, lineHeight: 22 },
});
