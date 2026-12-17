import {diagnostic} from './src/diagnostics/events';
import {HeaderHomeContext} from './src/components/BrandArt';
import {ActivityLine} from './src/components/ActivityLine';
import {AppText as Text} from './src/components/AppText';
import {usePushNavigation} from './src/notifications/usePushNavigation';
import { PolicyNavigation, PublicPolicyPage, type PolicyPage } from './src/components/moderation/PublicPolicies';
import { DeletionNavigation, deletionLink } from './src/auth/deletion';
import { DeletionScreen } from './src/screens/DeletionScreen';
import { SessionNotice } from './src/components/SessionNotice';
import { readRecoveryLink, type RecoveryLink } from './src/auth/recoveryLink';
import { RecoveryScreen } from './src/screens/RecoveryScreen';
import { playerError } from './src/multiplayer/playerError.ts';
import './src/auth/installStorage';
import { ui, uiLabel } from './src/i18n/copy';
import { readInvitation, type Invitation } from './src/multiplayer/invitations';
import {Image, Linking, Platform, View} from 'react-native';
import { branding } from './src/branding';
import { ThemeProvider } from './src/ThemeProvider';
import { useTheme } from './src/theme';
import { useEffect, useState } from 'react';
import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { LibreBaskerville_700Bold } from '@expo-google-fonts/libre-baskerville/700Bold';
import { CormorantGaramond_700Bold } from '@expo-google-fonts/cormorant-garamond/700Bold';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import { apiUrl } from './src/multiplayer/api';
import { readSession, saveSession } from './src/multiplayer/session';
import { completeSocialLogin, isSocialReturn } from './src/auth/social';
import { SharedRoomsScreen } from './src/screens/SharedRoomsScreen';
import { DistributedRoomsScreen } from './src/screens/DistributedRoomsScreen';
import { LanguageProvider } from './src/i18n/LanguageProvider';
import { useTranslation } from 'react-i18next';

export default function App() { return <LanguageProvider><ThemeProvider><AppContent /></ThemeProvider></LanguageProvider>; }

function AppContent() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [invitation, setInvitation] = useState<Invitation | null>(() => Platform.OS === 'web' ? readInvitation(globalThis.location.href) : null);
  const [inRooms, setInRooms] = useState(() => !!readSession(apiUrl) || !!invitation);
  const acknowledgePush=usePushNavigation(target => {setInvitation(target);setInRooms(true);setPolicy(null);setDeletionOpen(false);setRecovery(null);});
  const [recovery, setRecovery] = useState<RecoveryLink | null>(() => Platform.OS === 'web' ? readRecoveryLink(globalThis.location.href) : null);
  const [authVersion, setAuthVersion] = useState(0);
  const [authError, setAuthError] = useState('');
  const [finishingSignIn, setFinishingSignIn] = useState(() => Platform.OS === 'web' && isSocialReturn(globalThis.location.href));
  useEffect(() => {
    let active = true;
    async function finish(url: string | null) {
      if (!url || !isSocialReturn(url)) return;
      setFinishingSignIn(true);
      try {
        const session = await completeSocialLogin(url);
        if (!active) return;
        saveSession(apiUrl, { session, room: null, game: null });
        if (Platform.OS === 'web') setInvitation(readInvitation(globalThis.location.href));
        setAuthVersion(value => value + 1); setInRooms(true); setAuthError('');
      } catch (failure) {
        if (active) {
          setAuthError(playerError(failure, 'Could not complete sign-in. Please try again.'));
          if (Platform.OS === 'web') {
            const current = new URL(globalThis.location.href); current.searchParams.delete('social_attempt');
            current.searchParams.delete('social_code');
            globalThis.history.replaceState(null, '', current.href);
          }
        }
      } finally { if (active) setFinishingSignIn(false); }
    }
    if (Platform.OS === 'web') void finish(globalThis.location.href);
    else void Linking.getInitialURL().then(finish).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const open = (url: string | null) => {
      const recoveryLink = url && readRecoveryLink(url, Platform.OS === 'web'
        ? globalThis.location.origin
        : process.env.EXPO_PUBLIC_WEB_URL || 'https://bhidne-ho.lfactorial.com');
      if (recoveryLink) {
        setPolicy(null);
        setDeletionOpen(false);
        setRecovery(recoveryLink);
        if (Platform.OS === 'web') { const clean = new URL(globalThis.location.href); clean.hash = ''; clean.pathname = '/'; globalThis.history.replaceState(null, '', clean.href); }
        return;
      }
      const value = url && readInvitation(url); if (value) { setInvitation(value); setInRooms(true); } };
    if (Platform.OS === 'web') open(globalThis.location.href);
    else void Linking.getInitialURL().then(open).catch(() => {});
    const subscription = Linking.addEventListener('url', event => open(event.url));
    const onHashChange = () => open(globalThis.location.href);
    if (Platform.OS === 'web') globalThis.addEventListener('hashchange', onHashChange);
    return () => { subscription.remove(); if (Platform.OS === 'web') globalThis.removeEventListener('hashchange', onHashChange); };
  }, []);
  function dismissInvitation() {
    acknowledgePush(invitation?.eventId);
    setInvitation(current => current === invitation ? null : current);
    if (Platform.OS === 'web') { const url = new URL(globalThis.location.href); url.searchParams.delete('room'); url.searchParams.delete('match'); globalThis.history.replaceState(null, '', url.toString()); }
  }
  const policyPath=():PolicyPage|null=>{const p=Platform.OS==='web'?globalThis.location.pathname.replace(/^\/|\/$/g,''):'';return ['privacy','support','terms','community-rules'].includes(p)?p as PolicyPage:null;};
  const [policy,setPolicy]=useState<PolicyPage|null>(policyPath);
  useEffect(()=>{if(Platform.OS!=='web')return;const pop=()=>setPolicy(policyPath());globalThis.addEventListener('popstate',pop);return()=>globalThis.removeEventListener('popstate',pop);},[]);
  const openPolicy=(p:PolicyPage)=>{setPolicy(p);if(Platform.OS==='web')globalThis.history.pushState(null,'','/'+p);};
  const closePolicy=()=>{setPolicy(null);if(Platform.OS==='web')globalThis.history.replaceState(null,'','/');};
  const [deletionOpen,setDeletionOpen] = useState(() => Platform.OS === 'web' && globalThis.location.pathname.replace(/\/$/,'') === '/delete-account');
  const [deletionToken,setDeletionToken] = useState<string|null>(() => Platform.OS === 'web' ? deletionLink(globalThis.location.href) : null);
  useEffect(()=>{
    const accept=(url:string)=>{const proof=deletionLink(url);if(proof){setDeletionToken(proof);setDeletionOpen(true);
      if(Platform.OS==='web'){const clean=new URL(globalThis.location.href);clean.hash='';globalThis.history.replaceState(null,'',clean.href);}}};
    if(Platform.OS==='web')accept(globalThis.location.href);else void Linking.getInitialURL().then(url=>{if(url)accept(url);});
    const subscription=Linking.addEventListener('url',event=>accept(event.url));
    const hash=()=>accept(globalThis.location.href);if(Platform.OS==='web')globalThis.addEventListener('hashchange',hash);
    return()=>{subscription.remove();if(Platform.OS==='web')globalThis.removeEventListener('hashchange',hash);};
  },[]);
  const diagnosticScreen = policy ? 'policy' : deletionOpen ? 'deletion' : recovery ? 'recovery' : finishingSignIn ? 'sign-in' : inRooms || invitation ? 'rooms' : 'welcome';
  useEffect(() => { diagnostic('app.transition', {screen: diagnosticScreen}); }, [diagnosticScreen]);
  const [loaded, error] = useFonts({ Inter_400Regular, Inter_500Medium, LibreBaskerville_700Bold, CormorantGaramond_700Bold });
  if (!loaded && !error) return <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}>
    <Image source={branding.icon} accessibilityLabel={t('common.loading')} resizeMode="contain" style={{ width: 160, height: 160, borderRadius: 24 }} />
    <View style={{width:160,marginTop:12}}><ActivityLine/></View>
  </View>;
  return (
    <SafeAreaProvider><HeaderHomeContext.Provider value={()=>{closePolicy();setDeletionOpen(false);setRecovery(null);dismissInvitation();setInRooms(!!readSession(apiUrl));}}><PolicyNavigation.Provider value={openPolicy}><DeletionNavigation.Provider value={()=>setDeletionOpen(true)}>
      <SessionNotice />
      {!!authError && <Text accessibilityRole="alert" style={{ padding: 16, color: colors.danger }}>{uiLabel(authError, 'feedback')}</Text>}
      {policy ? <PublicPolicyPage page={policy} onBack={closePolicy} /> : deletionOpen ? <DeletionScreen key={deletionToken || 'account-deletion'} session={readSession(apiUrl)?.session || null} token={deletionToken} onClose={()=>{setDeletionOpen(false);setDeletionToken(null);setInRooms(true);if(Platform.OS==='web'&&globalThis.location.pathname.startsWith('/delete-account'))globalThis.history.replaceState(null,'','/');}} /> : recovery ? <RecoveryScreen key={recovery.token} link={recovery} onDone={reset => {
        if (reset) { saveSession(apiUrl, null); setAuthVersion(value => value + 1); }
        setRecovery(null); setInRooms(true);
      }} /> : finishingSignIn ? <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityLine /></View>
        : process.env.EXPO_PUBLIC_RUNTIME_MODE === 'distributed-integration' && (inRooms || invitation) ? <DistributedRoomsScreen key={authVersion} invitation={invitation} dismissInvitation={dismissInvitation} onExit={() => { dismissInvitation(); setInRooms(false); }} />
        : inRooms || invitation ? <SharedRoomsScreen key={authVersion} invitation={invitation} dismissInvitation={dismissInvitation} onExit={() => { dismissInvitation(); setInRooms(false); }} />
        : <WelcomeScreen onEnterLobby={() => setInRooms(true)} />}
    </DeletionNavigation.Provider></PolicyNavigation.Provider></HeaderHomeContext.Provider></SafeAreaProvider>
  );
}
