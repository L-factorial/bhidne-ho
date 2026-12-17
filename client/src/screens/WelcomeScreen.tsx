import {AppText as Text} from '../components/AppText';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { PolicyLinks } from '../components/moderation/PublicPolicies';
import { useUiLanguage } from '../i18n/useUiLanguage';
import { ui } from '../i18n/copy.ts';
import { radii, gameHeadingFinish, fonts, useTheme, useThemedStyles, type ThemeColors } from '../theme';
import { ThemeAction } from '../components/ThemeAction';
import { useState } from 'react';
import {Image, Pressable, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { branding } from '../branding';
import { BrandBanner } from '../components/BrandArt';
import {Practice} from '../practice/Practice';
import {Ionicons} from '@expo/vector-icons';
import { SignInButton } from '../components/SignInButton';
import { LanguageToggle } from '../components/LanguageToggle';
import { useTranslation } from 'react-i18next';

const wideLayoutWidth = 1160;
const widePanelWidth = 480;
const wideColumnGap = 48;

export function WelcomeScreen({ onEnterLobby }: { onEnterLobby: () => void }) {
  useUiLanguage();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width >= 1024;
  const paddingLeft = Math.max(insets.left, wide ? 40 : 16);
  const paddingRight = Math.max(insets.right, wide ? 40 : 16);
  const artworkWidth = Math.max(0, Math.min(wideLayoutWidth, width - paddingLeft - paddingRight) - widePanelWidth - wideColumnGap);
  const [practice,setPractice]=useState(false);
  const [notice, setNotice] = useState('');
  return (
    <LinearGradient colors={[colors.surface, colors.background, colors.background]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.page}>
      <ThemeBackdrop />
      <ScrollView contentContainerStyle={[styles.scroll, {
        paddingTop: Math.max(insets.top, wide ? 40 : 24), paddingBottom: Math.max(insets.bottom, 24),
        paddingLeft, paddingRight,
      }]}>
        <View style={[styles.layout, wide && styles.wideLayout]}>
          <View style={[styles.brandSide, wide && [styles.wideBrand, { width: artworkWidth }]]}>
            <View style={{ flexDirection: 'row', gap: 8 }}><LanguageToggle /><ThemeAction /></View>
            {wide ? <Image source={branding.landing} accessibilityLabel={ui("common.brand_art")} resizeMode="contain" style={{ width: artworkWidth, height: artworkWidth * 650 / 1090, marginTop: 16 }} /> : <>
              <BrandBanner />
              <View style={styles.mobileIntro}>
                <Text accessibilityRole="header" style={styles.mobileHeading}>{t('welcome.heading')}</Text>
                <Text style={styles.mobileSubtitle}>{t('welcome.subtitle')}</Text>
              </View>
            </>}
          </View>
          <View style={[styles.panel, wide ? styles.widePanel : styles.mobilePanel]}>
            {wide && <View style={styles.intro}>
              <Text accessibilityRole="header" style={styles.heading}>{t('welcome.heading')}</Text>
              <Text style={styles.subtitle}>{t('welcome.subtitle')}</Text>
            </View>}
            <SignInButton method="account" onPress={onEnterLobby} />
            <Text style={styles.helper}>{t('welcome.helper')}</Text>
            {!!notice && <View style={styles.notice} accessibilityLiveRegion="polite">
              <Text activity style={styles.noticeText}>{notice}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={t('welcome.dismissMessage')} onPress={() => setNotice('')} style={styles.dismiss}>
                <Text style={styles.dismissText}>{t('welcome.dismiss')}</Text>
              </Pressable>
            </View>}
            <View style={styles.divider}><View style={styles.dividerLine}/><Text style={{color:colors.accent,fontSize:22}}>♠</Text><View style={styles.dividerLine}/></View>
            <Pressable testID="guest-practice" accessibilityRole="button" onPress={()=>setPractice(true)}
              style={({pressed})=>({flexDirection:'row',alignItems:'center',justifyContent:'center',gap:12,minHeight:62,
                padding:10,borderRadius:radii.large,borderColor:colors.tableTrim,borderWidth:1,backgroundColor:pressed?colors.surfaceSelected:colors.surfaceRaised})}>
              <Ionicons name="hardware-chip-outline" size={26} color={colors.accent}/>
              <View style={{flexShrink:1,gap:2}}>
                <Text style={{fontFamily:fonts.medium,fontSize:16,color:colors.text}}>{ui('rooms.bot_practice')}</Text>
                <Text style={{fontSize:13,color:colors.textMuted}}>{ui('rooms.practice_guest')}</Text>
              </View>
            </Pressable>
            {practice && <Practice onExit={()=>setPractice(false)} onSignIn={onEnterLobby}/>}
            <PolicyLinks />
          </View>
        </View>
      </ScrollView>
    </LinearGradient>
  );
}
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background, overflow: 'hidden' },
  halo: { position: 'absolute', width: 760, height: 760, borderRadius: 380,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised, top: -360, left: -250 },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  layout: { width: '100%', maxWidth: 480, alignItems: 'center' },
  wideLayout: { maxWidth: wideLayoutWidth, flexDirection: 'row', alignItems: 'stretch', gap: wideColumnGap },
  brandSide: { alignItems: 'center', width: '100%' },
  wideBrand: { flexShrink: 0, justifyContent: 'center', paddingVertical: 32 },
  mobileIntro: { alignItems: 'center', marginTop: 13, gap: 6 },
  mobileHeading: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 31, color: colors.text, textAlign: 'center' },
  mobileSubtitle: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', fontStyle: 'italic' },
  panel: { backgroundColor: 'transparent' },
  widePanel: { width: widePanelWidth, flexShrink: 0, paddingHorizontal: 44, paddingTop: 48, paddingBottom: 24, justifyContent: 'center', minHeight: 320 },
  mobilePanel: { marginTop: 22, width: '100%', padding: 22, borderRadius: radii.large },
  intro: { alignItems: 'center', marginBottom: 48 },
  heading: { ...gameHeadingFinish(colors), fontFamily: fonts.display, fontSize: 52, color: colors.text, letterSpacing: -1.5, textAlign: 'center' },
  subtitle: { fontFamily: fonts.body, fontSize: 19, color: colors.textMuted, marginTop: 8, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 20, marginVertical: 25 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
  or: { fontFamily: fonts.body, fontSize: 14, color: colors.textMuted, textAlign: 'center', fontStyle: 'italic' },
  helper: { fontFamily: fonts.body, fontSize: 11, lineHeight: 18, color: colors.textMuted, textAlign: 'center', marginTop: 14 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 23 },
  wideFooter: { marginTop: 50 },
  footerButton: { minHeight: 44, minWidth: 60, alignItems: 'center', justifyContent: 'center' },
  footerText: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
  footerSeparator: { color: colors.textMuted, fontSize: 12 },
  notice: { backgroundColor: colors.surface, borderRadius: radii.medium, padding: 14, marginTop: 18 },
  noticeText: { fontFamily: fonts.body, fontSize: 12, lineHeight: 19, color: colors.text },
  dismiss: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  dismissText: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent },
});
