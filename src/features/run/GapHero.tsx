import { memo, useEffect, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { formatDelta, statusOf, type AdvantageStatus, type ComparisonReading, type GapTrail, type Pass } from '@/core';
import { GapPlot, gapSummary, type GapPlotProps } from '@/features/charts/GapPlot';
import { PLOT_INSETS } from '@/features/charts/gap-geometry';
import { GhostMark, Icon, Text, fonts, numeric, space, useTheme } from '@/ui';
import { useReduceMotion } from '@/ui/use-reduce-motion';

import { GapMeter } from './GapMeter';
import { passLine, raceOutcome, resultLine, spokenAdvantage, spokenName, spokenResult, statusLine, type RaceName } from './labels';

/** A pass is news this long, in run time (s): its words stay up, and its flash may play. */
const PASS_SEC = 3;
const FLASH_MS = 600;
const FADE_MS = 250;
const DIM = 0.45;
/** The ghost that stands in for the number before the first reading, as on a recording. */
const GHOST = 56;

export interface GapHeroProps {
  /** Null before the first reading. */
  reading: ComparisonReading | null;
  name: RaceName;
  /** Which ghost it is, from ghostLabel. */
  label: string;
  trail: GapTrail | null;
  /** Half-range (s) of the graph and the meter. */
  scale: number;
  reliable: boolean;
  /** Why the reading can't be trusted, or why there is none yet. */
  reason: string | null;
  lastPass: Pass | null;
  runSec: number;
  paused?: 'Paused' | 'Auto-paused' | null;
  /** The race is over (Anywhere, at the friend's distance): the gap stays, and the words say who won. */
  over?: boolean;
  /** Switches between the ghost and the reference; given only when there are both. */
  onSwitch?: () => void;
}

/** The run screen's centrepiece: the gap to your ghost as a number, in words, and as a graph with a meter. */
export function GapHero({ reading, name, label, trail, scale, reliable, reason, lastPass, runSec, paused, over, onSwitch }: GapHeroProps) {
  const { colors } = useTheme();
  const tall = useWindowDimensions().height >= 700;
  const advantage = reading?.advantage ?? null;
  const status = advantage === null ? null : statusOf(advantage);
  const news = useNews(lastPass, runSec, !!paused);
  const pass = news && status !== opposite(news.side) && !over ? news : null;
  // once it's over, the words are the result's: won by under the on-target band is still a win
  const result = over && advantage !== null ? raceOutcome(advantage) : null;
  const side = result ? RESULT_SIDE[result] : (pass?.side ?? status);
  const dimmed = !reliable && advantage !== null;
  const points = trail?.points ?? [];
  // a problem takes the place of the ghost's name, which can still be pressed
  const why = dimmed && reason ? <Line warning>{reason}</Line> : null;

  return (
    <View style={styles.hero}>
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={
          advantage === null
            ? 'Waiting for the first comparison'
            : result
              ? `Race over. ${spokenResult(advantage, name)}, ${spokenAdvantage(advantage, name)}`
              : spokenAdvantage(advantage, name)
        }
        accessibilityHint={!reliable && reason ? reason : undefined}
      >
        <GapNumber text={advantage === null ? null : formatDelta(advantage)} status={status} dimmed={dimmed} />
        <Text
          variant={tall ? 'title3' : 'headline'}
          weight="700"
          align="center"
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.2}
          style={advantage === null ? undefined : [styles.words, { color: wordsColor(colors, side) }, dimmed && styles.dimmed]}
        >
          {advantage === null
            ? (reason ?? 'Waiting for GPS')
            : result
              ? resultLine(advantage, name)
              : pass
                ? passLine(pass.side, name)
                : statusLine(advantage, name)}
        </Text>
      </View>

      {onSwitch ? (
        <Pressable
          onPress={onSwitch}
          hitSlop={space.m}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Switches between your ghost and your reference run"
          style={styles.switch}
        >
          {why ?? <Line>{label}</Line>}
          {why ? null : <Icon name="arrow.left.arrow.right" size={12} color={colors.secondaryLabel} fallback="⇄" />}
        </Pressable>
      ) : (
        (why ?? <Line>{label}</Line>)
      )}

      <View style={styles.graph}>
        <PassFlash pass={news} />
        {/* VoiceOver switches with the label above, so here it can read the graph and the meter */}
        <Pressable testID="gap-graph" style={styles.graphRow} onPress={onSwitch} disabled={!onSwitch} accessible={false}>
          <LivePlot
            variant="live"
            points={points}
            scale={scale}
            xMax={points.length > 0 ? points[points.length - 1].d : 0}
            dimmed={dimmed}
            accessibilityLabel={gapSummary({ maxAhead: trail?.maxAhead ?? 0, maxBehind: trail?.maxBehind ?? 0, current: advantage }, spokenName(name))}
          />
          <GapMeter advantage={advantage} scale={scale} name={name} dimmed={dimmed} />
        </Pressable>
        {paused ? (
          <View style={styles.paused} pointerEvents="none">
            <PausedPill label={paused} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const opposite = (side: Pass['side']) => (side === 'ahead' ? 'behind' : 'ahead');

const RESULT_SIDE = { won: 'ahead', lost: 'behind', tie: 'onTarget' } as const;

type Colors = ReturnType<typeof useTheme>['colors'];

const sideColor = (colors: Colors, status: AdvantageStatus | null) =>
  status === 'ahead' ? colors.ahead : status === 'behind' ? colors.behind : colors.label;

/** The words are small enough to need the darker tones in light mode. */
const wordsColor = (colors: Colors, status: AdvantageStatus | null) =>
  status === 'ahead' ? colors.aheadText : status === 'behind' ? colors.behindText : colors.label;

/** The pass while it's news. A pause ends that for good: run time stands still in one, however long it lasts. */
function useNews(pass: Pass | null, runSec: number, paused: boolean): Pass | null {
  const [old, setOld] = useState<number | null>(null);
  if (!pass) return null;
  if (paused && old !== pass.runSec) setOld(pass.runSec);
  return old === pass.runSec || runSec - pass.runSec > PASS_SEC ? null : pass;
}

/**
 * The secondary line under the words. A warning is the one bright line while the rest is dimmed. A long one
 * (a friend's long name, simulated, Anywhere) takes a second line before it shrinks.
 */
function Line({ children, warning }: { children: string; warning?: boolean }) {
  return (
    <Text variant="subheadline" color={warning ? 'behindText' : 'secondaryLabel'} weight={warning ? '600' : undefined} numeric align="center" numberOfLines={2} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={styles.line}>
      {children}
    </Text>
  );
}

/** "PAUSED" over the frozen graph, or under the clock. Not red, which would read as behind. */
export function PausedPill({ label }: { label: 'Paused' | 'Auto-paused' }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: colors.label }]}>
      <Icon name="pause.fill" size={11} color={colors.background} weight="bold" fallback="❚❚" />
      <Text variant="footnote" weight="700" maxFontSizeMultiplier={1.2} style={[styles.pillText, { color: colors.background }]}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

/** The trail is a new object with every publish; the graph only needs drawing again when it has a new point. */
const LivePlot = memo(GapPlot, (a: GapPlotProps, b: GapPlotProps) => {
  const p = a.points[a.points.length - 1];
  const q = b.points[b.points.length - 1];
  return (
    a.points.length === b.points.length &&
    p?.d === q?.d &&
    p?.advantage === q?.advantage &&
    a.scale === b.scale &&
    a.dimmed === b.dimmed &&
    a.accessibilityLabel === b.accessibilityLabel
  );
});

interface Shown {
  /** Null before the first reading. */
  text: string | null;
  status: AdvantageStatus | null;
}

/** The signed gap, as large as the phone allows; your ghost until there is one. It cross-fades when it changes sides. */
function GapNumber({ text, status, dimmed }: Shown & { dimmed: boolean }) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const { width, height, fontScale } = useWindowDimensions();
  const [shown, setShown] = useState<Shown>({ text, status });
  const [leaving, setLeaving] = useState<Shown | null>(null);
  if (shown.text !== text || shown.status !== status) {
    setShown({ text, status });
    if (shown.status !== status && !reduceMotion) setLeaving(shown);
  }

  const fontSize = Math.round(Math.max(80, Math.min(108, height * 0.12, width * 0.27)));
  const lineHeight = Math.round(fontSize * 1.08);
  const grow = height < 700 ? 1 : 1.15;
  const number = (s: Shown) =>
    s.text === null ? (
      // as tall as the number, so nothing moves when it arrives
      <View style={[styles.waiting, { height: lineHeight * Math.min(fontScale, grow) }]}>
        <GhostMark size={GHOST} color={colors.secondaryLabel} />
      </View>
    ) : (
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={grow}
        align="center"
        style={[styles.number, numeric, { fontSize, lineHeight, color: sideColor(colors, s.status) }]}
      >
        {s.text}
      </Text>
    );
  return (
    <View testID="gap-number" style={dimmed && styles.dimmed}>
      {leaving ? (
        <Fade key={`out-${leaving.status}`} to={0} style={StyleSheet.absoluteFill} onDone={() => setLeaving(null)}>
          {number(leaving)}
        </Fade>
      ) : null}
      <Fade key={`in-${status}`} to={1} instant={!leaving}>
        {number({ text, status })}
      </Fade>
    </View>
  );
}

/** Fades its child in or out once, when it appears. */
function Fade({
  to,
  instant,
  onDone,
  style,
  children,
}: {
  to: 0 | 1;
  instant?: boolean;
  onDone?: () => void;
  style?: typeof StyleSheet.absoluteFill;
  children: React.ReactNode;
}) {
  const [opacity] = useState(() => new Animated.Value(instant ? to : 1 - to));
  useEffect(() => {
    const anim = Animated.timing(opacity, { toValue: to, duration: FADE_MS, useNativeDriver: true });
    anim.start(({ finished }) => finished && onDone?.());
    return () => anim.stop();
    // runs once; a newer onDone does the same
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

/** One pulse behind the graph, on the side you are now on, for each pass after it appeared. */
function PassFlash({ pass }: { pass: Pass | null }) {
  const reduceMotion = useReduceMotion();
  const [before] = useState(pass?.runSec);
  if (!pass || pass.runSec === before || reduceMotion) return null;
  return <Pulse key={pass.runSec} side={pass.side} />;
}

function Pulse({ side }: { side: Pass['side'] }) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const anim = Animated.timing(progress, { toValue: 1, duration: FLASH_MS, easing: Easing.linear, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [progress]);
  const opacity = progress.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 0] });
  return (
    <Animated.View
      testID="gap-flash"
      pointerEvents="none"
      style={[styles.flash, { opacity }]}
      onLayout={(e: LayoutChangeEvent) => setBox(e.nativeEvent.layout)}
    >
      <Svg width={box.width} height={box.height}>
        <Defs>
          <LinearGradient id="pass-flash" x1="0" x2="0" y1={side === 'ahead' ? '1' : '0'} y2={side === 'ahead' ? '0' : '1'}>
            <Stop offset={0} stopColor={colors[side]} stopOpacity={0} />
            <Stop offset={0.5} stopColor={colors[side]} stopOpacity={0.5} />
            <Stop offset={1} stopColor={colors[side]} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width={box.width} height={box.height} fill="url(#pass-flash)" />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  hero: { flex: 1 },
  number: { fontFamily: fonts.rounded, fontWeight: '600', letterSpacing: -1 },
  waiting: { alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: DIM },
  words: { letterSpacing: 1.4 },
  line: { flexShrink: 1, marginTop: space.xxs },
  switch: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs + 2 },
  graph: { flex: 1, minHeight: 140, marginTop: space.s },
  graphRow: { flex: 1, flexDirection: 'row' },
  flash: { position: 'absolute', left: -space.xl, right: -space.xl, top: 0, bottom: 0 },
  // centred on the top guide line, above anything the graph draws
  paused: { position: 'absolute', left: 0, right: 0, top: PLOT_INSETS.live.top - 13, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, paddingHorizontal: space.m, paddingVertical: space.xs, borderRadius: 999 },
  pillText: { letterSpacing: 0.6 },
});
