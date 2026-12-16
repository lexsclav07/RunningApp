import { BAR_STEPS } from './bar';

/** The gap at one route position: `advantage` s (positive = ahead) at progress `d` m. */
export interface GapPoint { d: number; advantage: number }
/** The gap over a run, thinned for drawing. `maxAhead` and `maxBehind` (s, both ≥ 0) cover every point. */
export interface GapTrail { points: GapPoint[]; maxAhead: number; maxBehind: number }

/** Most points a trail has. */
export const TRAIL_POINTS = 160;
/** Points kept whatever the stride: the furthest ahead, the furthest behind and the latest. */
const EXTRA_POINTS = 3;
/** The scale leaves this much room over the largest gap. */
const SCALE_HEADROOM = 1.25;

/**
 * At most `max` (≥ 4) points of a gap series, in order: every 2^k-th point, plus the furthest ahead,
 * furthest behind and latest ones. k grows with the series and never shrinks, and each thinning keeps a
 * subset of the points before it, so a drawn line stays still as the run goes on.
 */
export function gapTrail(series: readonly GapPoint[], max: number = TRAIL_POINTS): GapTrail {
  const n = series.length;
  if (n === 0) return { points: [], maxAhead: 0, maxBehind: 0 };
  let ahead = 0;
  let behind = 0;
  for (let i = 1; i < n; i++) {
    if (series[i].advantage > series[ahead].advantage) ahead = i;
    if (series[i].advantage < series[behind].advantage) behind = i;
  }
  let stride = 1;
  if (n > max) {
    while (stride < n && Math.ceil(n / stride) + EXTRA_POINTS > max) stride *= 2;
  }
  const picked = new Set([ahead, behind, n - 1]);
  for (let i = 0; i < n; i += stride) picked.add(i);
  return {
    points: [...picked].sort((a, b) => a - b).map((i) => ({ ...series[i] })),
    maxAhead: Math.max(0, series[ahead].advantage),
    maxBehind: Math.max(0, -series[behind].advantage),
  };
}

/**
 * Half-range (s) shared by the gap graph and its meter: the smallest BAR_STEPS value ≥ 1.25 × the largest
 * gap, counting the one now (`current`, signed); the largest step when none is. With a trail's extremes,
 * which only grow, it never shrinks during a run.
 */
export function gapScale(extremes: { maxAhead: number; maxBehind: number }, current: number | null = null): number {
  const need = SCALE_HEADROOM * Math.max(extremes.maxAhead, extremes.maxBehind, Math.abs(current ?? 0));
  return BAR_STEPS.find((s) => s >= need) ?? BAR_STEPS[BAR_STEPS.length - 1];
}
