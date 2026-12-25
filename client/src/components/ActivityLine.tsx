import {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, StyleSheet, View} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {useTheme} from '../theme';
import {ui} from '../i18n/copy';

type Placement = 'header' | 'overlay' | 'inline';

// Only standalone loading screens and replacement controls need their own space.
export function ActivityLine({active = true, placement = 'inline'}: {active?: boolean; placement?: Placement}) {
  return active ? <Progress placement={placement} /> : null;
}

function Progress({placement}: {placement: Placement}) {
  const {colors} = useTheme();
  const inline = placement === 'inline';
  const opacity = useRef(new Animated.Value(0)).current;
  const [reduced, setReduced] = useState<boolean>();
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => true).then(value => {
      if (current) setReduced(value);
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { current = false; sub.remove(); };
  }, []);
  useEffect(() => {
    if (reduced === undefined) return;
    // Skip short refreshes. Only the tint animates, never the header or its children.
    const fade = (toValue: number, duration: number) =>
      Animated.timing(opacity, {toValue, duration, useNativeDriver: true, isInteraction: false});
    const animation = Animated.sequence([
      fade(1, 420),
      Animated.loop(Animated.sequence([fade(.32, 1100), fade(1, 1100)])),
    ]);
    const timer = setTimeout(() => {
      if (reduced) opacity.setValue(1);
      else animation.start();
    }, inline ? 0 : 220);
    return () => { clearTimeout(timer); animation.stop(); };
  }, [inline, reduced, opacity]);

  return <View testID="activity-line" accessibilityRole="progressbar" accessibilityLabel={ui('common.loading_bhidne_ho')}
    accessibilityState={{busy:true}} pointerEvents="none" style={styles[placement]}>
    <Animated.View style={[styles.content, {opacity}]}>
      {inline ? [0,1,2].map(i => <View key={i} style={[styles.dot, {backgroundColor:colors.accent}]} />)
        : <LinearGradient colors={['transparent', colors.accent]} style={[StyleSheet.absoluteFill, {opacity:.2}]} />}
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  header: {position:'absolute', left:0, right:0, bottom:0, height:'60%', maxHeight:36},
  overlay: {position:'absolute', left:0, right:0, top:0, height:36},
  inline: {alignSelf:'center', width:32, height:18},
  content: {flex:1, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:4},
  dot: {width:5, height:5, borderRadius:3},
});
