import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Text, fonts, numeric, space, useTheme } from '@/ui';
import { useReduceMotion } from '@/ui/use-reduce-motion';

/**
 * Full-screen "3, 2, 1, Go" before a run. Ticks are scheduled from the moment it appears, so they don't
 * drift; `onTick` gets each remaining count (… 1, then 0 for "Go"), and `onDone` runs once at "Go" or
 * on Start Now. Cancel stops it without calling `onDone`.
 */
export function Countdown({
  seconds,
  title,
  onTick,
  onDone,
  onCancel,
}: {
  seconds: number;
  title: string;
  onTick: (remaining: number) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [remaining, setRemaining] = useState(seconds);
  const [scale] = useState(() => new Animated.Value(1));
  const stopped = useRef(false);

  const advance = (n: number) => {
    if (stopped.current) return;
    setRemaining(n);
    onTick(n);
    if (!reduceMotion) {
      scale.setValue(1.3);
      Animated.spring(scale, { toValue: 1, friction: 6, useNativeDriver: true }).start();
    }
    if (n === 0) {
      stopped.current = true;
      onDone();
    }
  };
  const show = useEffectEvent(advance);

  useEffect(() => {
    const t0 = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (n: number) => {
      timer = setTimeout(
        () => {
          show(n);
          if (n > 0) schedule(n - 1);
        },
        Math.max(0, t0 + (seconds - n) * 1000 - Date.now()),
      );
    };
    show(seconds);
    if (seconds > 0) schedule(seconds - 1);
    return () => clearTimeout(timer);
  }, [seconds]);

  const startNow = () => advance(0);
  const cancel = () => {
    stopped.current = true;
    onCancel();
  };

  const label = remaining > 0 ? String(remaining) : 'Go';
  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
        <View style={styles.center}>
          {/* "Anywhere vs Sam" or the route's name: a long friend's name shrinks rather than cut off */}
          <Text variant="headline" color="secondaryLabel" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
            {title}
          </Text>
          <Animated.View style={{ transform: [{ scale }] }}>
            <Text
              style={[styles.count, numeric, { color: colors.accent }]}
              accessibilityRole="timer"
              accessibilityLabel={remaining > 0 ? `Starting in ${remaining}` : 'Go'}
              testID="countdown-value"
            >
              {label}
            </Text>
          </Animated.View>
          <Text variant="subheadline" color="secondaryLabel" align="center">
            Keep Ghost Pace open until Go. The clock starts then.
          </Text>
        </View>
        <View style={styles.actions}>
          <Button size="large" variant="tinted" title="Start Now" onPress={startNow} disabled={remaining === 0} />
          <Button variant="plain" title="Cancel" onPress={cancel} disabled={remaining === 0} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.l, paddingHorizontal: space.xxxl },
  count: { fontFamily: fonts.rounded, fontSize: 160, lineHeight: 180, fontWeight: '700', textAlign: 'center', minWidth: 200 },
  actions: { paddingHorizontal: space.l, paddingBottom: space.l, gap: space.xs },
});
