import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { calloutStart, roundTiming } from './roundTiming';
import type { Table } from './table';

// One local timeline per server reveal, independent of polling and the next round's locks.
type Stage = 'backs' | 'faces' | 'clashes' | 'callout' | 'decision' | 'result';
export type Playback = { stage: Stage; motion?: Animated.Value };

export function useRoundPlayback(table?: Table): Playback | undefined {
  const [motion] = useState(() => new Animated.Value(0));
  const [reduced, setReduced] = useState(true);
  const [stage, setStage] = useState<Stage>();
  const match = table?.match;
  const round = table?.rounds.length ?? 0;
  const timing = roundTiming(table?.rounds[round - 1]);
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
    if (timing.callout) timers.push(setTimeout(() => setStage('callout'), calloutStart));
    return () => {
      animation.stop();
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [match, round, motion, timing]);

  return stage ? { stage, motion: reduced ? undefined : motion } : undefined;
}

export function tween(motion: Animated.Value, inputRange: number[], outputRange: number[]) {
  return motion.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
}
