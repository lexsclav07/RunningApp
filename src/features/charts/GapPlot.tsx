import { useEffect, useId, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { TRAIL_POINTS, formatDistance, gapTrail, statusOf, type Climb, type GapPoint } from '@/core';
import { GhostMark, Text, useTheme } from '@/ui';
import { useReduceMotion } from '@/ui/use-reduce-motion';

import { PLOT_INSETS, gapGeometry, kmTicks, scaleLabel, steady, type GapGeometry, type PlotInset, type PlotVariant } from './gap-geometry';

/** Size (pt) of the ghost at the end of the ghost line in a report; on the run screen the meter carries it. */
const REPORT_GHOST = 20;
/** The small peak that marks a shaded hill. */
const PEAK_W = 8;
const YOU_R = 6;
const HALO_R = 16;
const DRAW_IN_MS = 600;
/** Room (pt) around the highest and lowest points of a live line, about its own width. */
const PEAK_ROOM = 3;
/** A mini graph's smallest half-range (s), so a level race still looks level. */
const MINI_MIN_SCALE = 6;

/** A mini graph's half-range (s): it zooms in to the largest gap, within `scale`. */
export function miniScale(scale: number, { maxAhead, maxBehind }: { maxAhead: number; maxBehind: number }): number {
  return Math.min(scale, Math.max(MINI_MIN_SCALE, maxAhead, maxBehind));
}

/**
 * Fill strength by height, 0 = at the ghost line, 1 = at full scale. It starts well above nothing and rises
 * early, so a gap of a second or two still shows.
 */
const FILL_STOPS = {
  dark: [[0, 0.45], [0.35, 0.64], [1, 0.88]],
  light: [[0, 0.34], [0.35, 0.52], [1, 0.75]],
} as const;

export interface GapPlotProps {
  points: readonly GapPoint[];
  /** Half-range (s), from gapScale. */
  scale: number;
  /** Route distance (m) at the right edge: progress so far, or the route's length. */
  xMax: number;
  /** Omitted: fills its parent. */
  height?: number;
  variant: PlotVariant;
  /** Shaded in a report. */
  climbs?: readonly Climb[];
  /** The latest reading can't be trusted. */
  dimmed?: boolean;
  /** Draws the line in from the left once, when it first appears. */
  drawIn?: boolean;
  accessibilityLabel: string;
}

/**
 * The gap to your ghost along the route: ahead is above the ghost line, behind is below. 'live' and
 * 'report' mark you with the app icon's white dot and label the scale; 'mini' is the bare shape.
 */
export function GapPlot({ points, scale, xMax, height, variant, climbs, dimmed, drawIn, accessibilityLabel }: GapPlotProps) {
  const { colors } = useTheme();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setBox((b) => (b.width === w && b.height === h ? b : { width: w, height: h }));
  };
  const size = { width: box.width, height: height ?? box.height };
  const inset = PLOT_INSETS[variant];
  const mini = variant === 'mini';
  const smooth = steady(points);
  // a small plot has no room for every point, nor for unused height: it zooms in to the largest gap
  const thin = mini ? gapTrail(smooth, Math.min(TRAIL_POINTS, Math.max(12, Math.round(size.width / 2.5)))) : null;
  const geo = gapGeometry({
    points: thin?.points ?? smooth,
    ...size,
    scale: thin ? miniScale(scale, thin) : scale,
    xMax,
    inset,
    // the live fill runs on into the meter, whose level it shares
    tail: variant === 'live' ? inset.right : 0,
    peakRoom: variant === 'live' ? PEAK_ROOM : 0,
  });
  const ready = size.width > 0 && size.height > 0;
  const started = geo.last !== null;
  const report = variant === 'report';
  const gutter = report ? inset.right : 0;
  const trace =
    ready && started ? <Trace geo={geo} latest={points[points.length - 1].advantage} {...size} inset={inset} mini={mini} /> : null;

  return (
    <View
      onLayout={onLayout}
      style={[height === undefined ? styles.fill : { height }, dimmed && styles.dimmed]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {ready ? (
        <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height}>
          {report ? <Course climbs={climbs} xMax={xMax} x={geo.x} {...size} inset={inset} /> : null}
          <Line
            testID="gap-ghost-line"
            x1={0}
            x2={report ? size.width - REPORT_GHOST - 3 : size.width}
            y1={geo.zeroY}
            y2={geo.zeroY}
            stroke={colors.label}
            strokeOpacity={mini ? 0.4 : 0.5}
            strokeWidth={mini ? 1 : 1.5}
          />
        </Svg>
      ) : null}
      {drawIn && trace ? <DrawIn width={size.width}>{trace}</DrawIn> : trace}
      {!mini && started ? (
        <>
          <Guide sign="+" scale={scale} inset={inset} right={gutter} />
          <Guide sign="−" scale={scale} inset={inset} right={gutter} />
        </>
      ) : null}
      {variant === 'live' && started ? (
        <View style={styles.ends} pointerEvents="none">
          <AxisText>start</AxisText>
          <AxisText>{formatDistance(xMax)}</AxisText>
        </View>
      ) : null}
      {report && ready ? (
        <>
          <KmLabels ticks={kmTicks(xMax, size.width - inset.left - inset.right)} x={geo.x} />
          <View style={[styles.ghost, { top: geo.zeroY - REPORT_GHOST / 2 }]}>
            <GhostMark size={REPORT_GHOST} />
          </View>
        </>
      ) : null}
    </View>
  );
}

interface PlotBox { width: number; height: number; inset: PlotInset }

/** A report's hills, shaded, and its kilometre ticks. */
function Course({ climbs, xMax, x, width, height, inset }: PlotBox & { climbs?: readonly Climb[]; xMax: number; x: GapGeometry['x'] }) {
  const { colors } = useTheme();
  const bottom = height - inset.bottom;
  return (
    <G>
      {(climbs ?? []).map((c, i) => {
        const from = x(c.startD);
        const w = Math.max(0, x(c.endD) - from);
        return (
          <G key={c.startD} testID={`gap-climb-${i}`}>
            <Rect x={from} y={inset.top} width={w} height={bottom - inset.top} rx={3} fill={colors.fill} />
            {w >= PEAK_W + 2 ? <Path d={`M${from + (w - PEAK_W) / 2} ${bottom - 5}l${PEAK_W / 2} -6l${PEAK_W / 2} 6Z`} fill={colors.secondaryLabel} /> : null}
          </G>
        );
      })}
      {kmTicks(xMax, width - inset.left - inset.right).map((d) => (
        <Line key={d} x1={x(d)} x2={x(d)} y1={bottom} y2={bottom + 5} stroke={colors.tertiaryLabel} strokeWidth={1} />
      ))}
    </G>
  );
}

/** The fill, the line and you, glowing in the colour of the side you're on. */
function Trace({ geo, latest, width, height, inset, mini }: PlotBox & { geo: GapGeometry; latest: number; mini: boolean }) {
  const { colors, dark } = useTheme();
  const id = useId();
  const stops = FILL_STOPS[dark ? 'dark' : 'light'];
  const last = geo.last;
  const status = statusOf(latest);
  const glow = status === 'ahead' ? colors.ahead : status === 'behind' ? colors.behind : colors.label;
  const glowOpacity = status === 'onTarget' ? 0.25 : 0.5;
  return (
    <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
      <Defs>
        <LinearGradient id={`${id}fill`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={inset.top} y2={height - inset.bottom}>
          {[
            ...stops.map(([at, opacity]) => <Stop key={`a${at}`} offset={0.5 - at / 2} stopColor={colors.ahead} stopOpacity={opacity} />).reverse(),
            ...stops.map(([at, opacity]) => <Stop key={`b${at}`} offset={0.5 + at / 2} stopColor={colors.behind} stopOpacity={opacity} />),
          ]}
        </LinearGradient>
        {last && !mini ? (
          <RadialGradient id={`${id}halo`} gradientUnits="userSpaceOnUse" cx={last.x} cy={last.y} r={HALO_R}>
            <Stop offset={YOU_R / HALO_R} stopColor={glow} stopOpacity={glowOpacity} />
            <Stop offset={1} stopColor={glow} stopOpacity={0} />
          </RadialGradient>
        ) : null}
      </Defs>
      {geo.area ? <Path testID="gap-fill" d={geo.area} fill={`url(#${id}fill)`} /> : null}
      {geo.line ? (
        <Path
          testID="gap-line"
          d={geo.line}
          fill="none"
          stroke={colors.label}
          strokeWidth={mini ? (height < 40 ? 1.5 : 2) : 2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ) : null}
      {last && !mini ? (
        <G testID="gap-you">
          <Circle cx={last.x} cy={last.y} r={HALO_R} fill={`url(#${id}halo)`} />
          {/* the icon's runner: a white dot cut out of the line by a dark ring */}
          <Circle cx={last.x} cy={last.y} r={YOU_R + 2} fill="#000000" />
          <Circle cx={last.x} cy={last.y} r={YOU_R} fill="#FFFFFF" />
        </G>
      ) : null}
    </Svg>
  );
}

/** A dashed line at + or − the scale, with its value. */
function Guide({ sign, scale, inset, right }: { sign: '+' | '−'; scale: number; inset: PlotInset; right: number }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.guide, { right }, sign === '+' ? { top: inset.top - GUIDE_H / 2 } : { bottom: inset.bottom - GUIDE_H / 2 }]} pointerEvents="none">
      <AxisText>{`${sign}${scaleLabel(scale)}`}</AxisText>
      <Svg testID="gap-guide" style={styles.guideLine} height={1}>
        <Line x1="0" x2="100%" y1={0.5} y2={0.5} stroke={colors.tertiaryLabel} strokeWidth={1} strokeDasharray={[2, 4]} />
      </Svg>
    </View>
  );
}

/** Kilometres under their ticks; the last one carries the unit. */
function KmLabels({ ticks, x }: { ticks: number[]; x: GapGeometry['x'] }) {
  return ticks.map((d, i) => (
    <View key={d} style={[styles.km, { left: x(d) - KM_W / 2 }]} pointerEvents="none">
      <AxisText>{i === ticks.length - 1 ? `${d / 1000} km` : `${d / 1000}`}</AxisText>
    </View>
  ));
}

function AxisText({ children }: { children: string }) {
  return (
    <Text variant="caption" color="secondaryLabel" weight="500" numeric numberOfLines={1} maxFontSizeMultiplier={1.3}>
      {children}
    </Text>
  );
}

/** Uncovers its child from left to right: the window slides in while its content stays put. */
function DrawIn({ width, children }: { width: number; children: ReactNode }) {
  const reduceMotion = useReduceMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const anim = Animated.timing(progress, { toValue: 1, duration: DRAW_IN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [progress]);
  if (reduceMotion) return children;
  const shift = (from: number) => ({ transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] });
  return (
    <Animated.View testID="gap-reveal" style={[StyleSheet.absoluteFill, styles.window, shift(-width)]} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, shift(width)]}>{children}</Animated.View>
    </Animated.View>
  );
}

const spoken = (sec: number) => {
  const total = Math.round(Math.abs(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? '' : 's'}`;
  return [m > 0 ? unit(m, 'minute') : '', s > 0 || m === 0 ? unit(s, 'second') : ''].filter(Boolean).join(' ');
};

/**
 * The graph in words: "Ahead of your ghost by 12 seconds. Furthest ahead 18 seconds, furthest behind
 * 6 seconds." `name` is what you race, as it reads in the sentence.
 */
export function gapSummary({ maxAhead, maxBehind, current }: { maxAhead: number; maxBehind: number; current: number | null }, name = 'your ghost'): string {
  const ahead = Math.round(maxAhead) > 0;
  const behind = Math.round(maxBehind) > 0;
  const extremes =
    ahead || behind
      ? `${ahead ? `Furthest ahead ${spoken(maxAhead)}` : 'Never ahead'}, ${behind ? `furthest behind ${spoken(maxBehind)}` : 'never behind'}.`
      : null;
  if (current === null) return extremes ?? `No comparison with ${name} yet.`;
  const status = statusOf(current);
  const now =
    status === 'onTarget' ? `On target with ${name}.` : `${status === 'ahead' ? 'Ahead of' : 'Behind'} ${name} by ${spoken(current)}.`;
  return extremes ? `${now} ${extremes}` : now;
}

const GUIDE_H = 20;
const KM_W = 48;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dimmed: { opacity: 0.45 },
  guide: { position: 'absolute', left: 0, height: GUIDE_H, flexDirection: 'row', alignItems: 'center', gap: 6 },
  // the height has to be in the style: without a width, react-native-svg doesn't size the native view from its props
  guideLine: { flex: 1, height: 1 },
  ends: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'space-between' },
  km: { position: 'absolute', bottom: 0, width: KM_W, alignItems: 'center' },
  ghost: { position: 'absolute', right: 0 },
  window: { overflow: 'hidden' },
});
