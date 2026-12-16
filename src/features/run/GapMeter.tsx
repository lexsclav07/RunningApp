import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { barGeometry, spokenDelta } from '@/core';
import { PLOT_INSETS } from '@/features/charts/gap-geometry';
import { GhostMark, useTheme } from '@/ui';
import { useReduceMotion } from '@/ui/use-reduce-motion';

import { SPOKEN_NAME, type RaceName } from './labels';

export const METER_WIDTH = 28;
const GHOST = 18;
/** The clearing around the ghost, narrower than the meter so the fill of a small gap shows on both sides of it. */
const DISC = 22;

/** Settles in about a quarter of a second, without a visible bounce. */
const SPRING = { stiffness: 380, damping: 36, mass: 1, useNativeDriver: true } as const;

export interface GapMeterProps {
  /** Seconds ahead (+) or behind (−); null before the first reading. */
  advantage: number | null;
  /** Half-range (s), shared with the graph beside it. */
  scale: number;
  name: RaceName;
  /** The latest reading can't be trusted. */
  dimmed?: boolean;
}

/**
 * The gap now, as a column beside the live graph and on its scale: it fills up from the ghost when you're
 * ahead and down when you're behind. Stretches to the graph's height.
 */
export function GapMeter({ advantage, scale, name, dimmed }: GapMeterProps) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const { side, fraction } = barGeometry(advantage, scale);
  const level = side === 'behind' ? -fraction : fraction;
  // one signed level for both halves, so a pass runs through the ghost line
  const [anim] = useState(() => new Animated.Value(level));
  const target = useRef(level);

  useEffect(() => {
    if (target.current === level) return;
    target.current = level;
    if (reduceMotion) anim.setValue(level);
    else Animated.spring(anim, { toValue: level, ...SPRING }).start();
  }, [anim, level, reduceMotion]);

  const fill = (half: 'ahead' | 'behind') => {
    const scaleY = anim.interpolate({ inputRange: [-1, 0, 1], outputRange: half === 'ahead' ? [0, 0, 1] : [1, 0, 0], extrapolate: 'clamp' });
    return (
      <View style={styles.half}>
        <Animated.View
          testID={`meter-fill-${half}`}
          style={[styles.fill, { backgroundColor: colors[half], transformOrigin: half === 'ahead' ? 'bottom' : 'top', transform: [{ scaleY }] }]}
        />
      </View>
    );
  };

  return (
    <View
      style={[styles.meter, dimmed && styles.dimmed]}
      accessible
      accessibilityLabel={`Gap to ${SPOKEN_NAME[name]}`}
      accessibilityValue={{
        min: -scale,
        max: scale,
        now: advantage === null ? 0 : Math.round(Math.min(scale, Math.max(-scale, advantage))),
        // without it iOS reads the value as a percentage
        text: advantage === null ? 'no reading yet' : spokenDelta(advantage),
      }}
    >
      <View style={[styles.track, advantage !== null && { backgroundColor: colors.fill }]}>
        {fill('ahead')}
        {fill('behind')}
      </View>
      <View style={styles.ghost} pointerEvents="none">
        <View testID="meter-ghost" style={[styles.ghostDisc, { backgroundColor: colors.background }]}>
          <GhostMark size={GHOST} />
        </View>
      </View>
    </View>
  );
}

const { top, bottom } = PLOT_INSETS.live;

const styles = StyleSheet.create({
  meter: { width: METER_WIDTH, alignSelf: 'stretch', paddingTop: top, paddingBottom: bottom },
  dimmed: { opacity: 0.45 },
  track: { flex: 1, borderRadius: METER_WIDTH / 2, overflow: 'hidden' },
  half: { flex: 1 },
  fill: { flex: 1 },
  ghost: { position: 'absolute', top, bottom, left: 0, right: 0, justifyContent: 'center' },
  ghostDisc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
});
