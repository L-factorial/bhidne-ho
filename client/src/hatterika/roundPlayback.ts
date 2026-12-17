import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import type { Reveal, Table } from './table';

// One local timeline per server reveal, independent of polling and the next round's locks.
export function cancelledBids(reveal?: Reveal) {
  const bids = Object.values(reveal?.bids ?? {});
  return new Set(bids.filter((v, i) => bids.indexOf(v) !== i));
}

export const calloutStart = 2350;
const normal = { flip: 450, cancel: 1350, decide: calloutStart, fly: 2950, land: 3850, end: 5200 };
const extra = 2000;
const clash = {
  ...normal,
  decide: normal.decide + extra,
  fly: normal.fly + extra,
  land: normal.land + extra,
  end: normal.end + extra,
};
export function roundTiming(hasClash: boolean) {
  return hasClash ? clash : normal;
}
type Stage = 'backs' | 'faces' | 'clashes' | 'callout' | 'decision' | 'result';
export type Playback = { stage: Stage; motion?: Animated.Value };

export function useRoundPlayback(table?: Table): Playback | undefined {
  const [motion] = useState(() => new Animated.Value(0));
  const [reduced, setReduced] = useState(true);
  const [stage, setStage] = useState<Stage>();
  const match = table?.match;
  const round = table?.rounds.length ?? 0;
  const hasClash = cancelledBids(table?.rounds[round - 1]).size > 0;
  const previous = useRef<{ match?: string; round: number }>(undefined);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active) setReduced(value);
      })
      .catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      listener.remove();
    };
  }, []);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { match, round };
    // Restoring an already played round should not replay or block a pending bid.
    if (!match || last?.match !== match || round !== last.round + 1) {
      setStage(undefined);
      return;
    }
    const timing = roundTiming(hasClash);
    setStage('backs');
    motion.setValue(0);
    const animation = Animated.timing(motion, {
      toValue: timing.end,
      duration: timing.end,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    animation.start();
    const timers = [
      setTimeout(() => setStage('faces'), timing.flip),
      setTimeout(() => setStage('clashes'), timing.cancel),
      setTimeout(() => setStage('decision'), timing.decide),
      setTimeout(() => setStage('result'), timing.land),
      setTimeout(() => setStage(undefined), timing.end),
    ];
    if (hasClash) timers.push(setTimeout(() => setStage('callout'), calloutStart));
    return () => {
      animation.stop();
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [match, round, motion, hasClash]);

  return stage ? { stage, motion: reduced ? undefined : motion } : undefined;
}

export function tween(motion: Animated.Value, inputRange: number[], outputRange: number[]) {
  return motion.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
}
