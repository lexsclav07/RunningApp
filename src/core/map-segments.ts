import type { LatLon } from './types';

export type SegmentSide = 'ahead' | 'behind' | 'even';

export interface AdvantageSegment {
  side: SegmentSide;
  coords: LatLon[];
}

/** Advantage (s) at route progress `d`, linearly interpolated from a series sorted by d (clamped at the ends). */
function advantageAt(series: readonly { d: number; advantage: number }[], d: number): number {
  if (d <= series[0].d) return series[0].advantage;
  const last = series[series.length - 1];
  if (d >= last.d) return last.advantage;
  let lo = 0;
  let hi = series.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid].d <= d) lo = mid;
    else hi = mid;
  }
  const a = series[lo];
  const b = series[hi];
  return b.d > a.d ? a.advantage + ((d - a.d) / (b.d - a.d)) * (b.advantage - a.advantage) : a.advantage;
}

/**
 * Splits a route line into stretches by where the runner was ahead (advantage ≥ band), behind (≤ −band)
 * or even, for colouring a map. Consecutive stretches share their boundary point so the line is unbroken.
 * Without a series the whole route is one 'even' stretch.
 */
export function advantageSegments(
  points: readonly (LatLon & { d: number })[],
  series: readonly { d: number; advantage: number }[],
  band = 2,
): AdvantageSegment[] {
  if (points.length < 2) return [];
  const sorted = [...series].filter((p) => Number.isFinite(p.d) && Number.isFinite(p.advantage)).sort((a, b) => a.d - b.d);
  const sideAt = (d: number): SegmentSide => {
    if (sorted.length === 0) return 'even';
    const a = advantageAt(sorted, d);
    return a >= band ? 'ahead' : a <= -band ? 'behind' : 'even';
  };
  const out: AdvantageSegment[] = [];
  let current: AdvantageSegment | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const side = sideAt((a.d + b.d) / 2);
    if (!current || current.side !== side) {
      current = { side, coords: [{ lat: a.lat, lon: a.lon }] };
      out.push(current);
    }
    current.coords.push({ lat: b.lat, lon: b.lon });
  }
  return out;
}
