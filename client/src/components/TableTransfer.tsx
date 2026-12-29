import {ActivityLine} from './ActivityLine';
import {useEffect,useState} from 'react';
import {Pressable, Image, Text, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {branding} from '../branding';
import {ui} from '../i18n/copy';
import {useUiLanguage} from '../i18n/useUiLanguage';
import {fonts,useTheme} from '../theme';

export function TableTransfer({onBack}:{onBack:()=>void}){
  const [slow,setSlow]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>setSlow(true),4000);
    return ()=>clearTimeout(timer);
  },[]);
  useUiLanguage();
  const {colors}=useTheme();
  const {width,height}=useWindowDimensions();
  const insets=useSafeAreaInsets();
  const artworkWidth=Math.max(0,Math.min(440,width-insets.left-insets.right-48,
    (height-insets.top-insets.bottom-(slow?192:132))*1090/650));
  return <View testID="table-transfer" accessibilityViewIsModal style={{position:'absolute',inset:0,
    backgroundColor:colors.background,alignItems:'center',justifyContent:'center',gap:24,zIndex:20,
    paddingTop:Math.max(24,insets.top),paddingBottom:Math.max(24,insets.bottom),
    paddingLeft:Math.max(24,insets.left),paddingRight:Math.max(24,insets.right)}}>
    <Image testID="table-transfer-art" source={branding.landing} accessibilityLabel={ui('common.brand_art')}
      resizeMode="contain" style={{width:artworkWidth,height:artworkWidth*650/1090}} />
    <View style={{alignItems:'center',gap:10}}>
      <ActivityLine />
      <Text accessibilityLiveRegion="polite" style={{color:colors.textMuted,fontFamily:fonts.body,
        fontSize:12,lineHeight:18,textAlign:'center',maxWidth:280}}>{ui('feedback.taking_you_to_table')}</Text>
      {slow && <Pressable accessibilityRole="button" onPress={onBack} style={{minHeight:48,justifyContent:'center',paddingHorizontal:16}}>
        <Text style={{fontFamily:fonts.medium,color:colors.accent}}>{ui('common.back_to_lobby')}</Text>
      </Pressable>}
    </View>
  </View>;
}
