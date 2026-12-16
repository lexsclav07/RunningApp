import type { GapPoint } from '@/core';

/** Space (pt) kept free on each side of the plotted area. */
export interface PlotInset { top: number; right: number; bottom: number; left: number }

export type PlotVariant = 'live' | 'report' | 'mini';

/**
 * Where each graph plots inside its box. The run screen's meter uses the live top and bottom, so both share
 * one scale. The bottom holds the distance labels; the right leaves room for the dot's halo, or in a report
 * for the ghost at the end of its line.
 */
export const PLOT_INSETS: Record<PlotVariant, PlotInset> = {
  live: { top: 10, right: 16, bottom: 30, left: 0 },
  report: { top: 10, right: 34, bottom: 30, left: 0 },
  mini: { top: 2, right: 2, bottom: 2, left: 2 },
};

export interface GapGeometry {
  /** SVG path through the points; '' with fewer than two. */
  line: string;
  /** The area between the line and the ghost line; '' with fewer than two points. */
  area: string;
  /** Height of the ghost line. */
  zeroY: number;
  /** Where the latest point is drawn; null without points. */
  last: { x: number; y: number } | null;
  /** Height of an advantage (s), clamped to ± scale. */
  y: (advantage: number) => number;
  /** Position of a route distance (m), clamped to 0…xMax; the right edge ("now") while xMax is 0. */
  x: (d: number) => number;
}

interface XY { x: number; y: number }

const NO_INSET: PlotInset = { top: 0, right: 0, bottom: 0, left: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Paths keep 1/100 pt: finer than any screen, and it keeps them short. */
const round = (v: number) => Math.round(v * 100) / 100;
const at = (p: XY) => `${round(p.x)} ${round(p.y)}`;

/** Leaves out points closer than `room` pt to the highest or the lowest one, which would nick the line there. */
function clearPeaks(p: XY[], room: number): XY[] {
  if (!(room > 0) || p.length < 3) return p;
  const tips = [p.reduce((a, b) => (b.y < a.y ? b : a)), p.reduce((a, b) => (b.y > a.y ? b : a))];
  return p.filter((q, i) => i === 0 || i === p.length - 1 || tips.includes(q) || tips.every((t) => Math.hypot(q.x - t.x, q.y - t.y) >= room));
}

/**
 * Tangents (dy/dx) of a monotone cubic through points whose x strictly increases (Fritsch–Carlson, 1980):
 * flat at every peak and dip, and limited so the curve never leaves the range of its two end points.
 */
function tangents(p: readonly XY[]): number[] {
  const slope: number[] = [];
  for (let i = 0; i + 1 < p.length; i++) slope.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x));
  const m = p.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === p.length - 1) return slope[i - 1];
    return slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  });
  for (let i = 0; i < slope.length; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const r = Math.hypot(a, b);
    if (r > 3) {
      m[i] = (3 / r) * a * slope[i];
      m[i + 1] = (3 / r) * b * slope[i];
    }
  }
  return m;
}

/** Curve commands from the first point to the last; '' for a single point. */
function curve(p: readonly XY[]): string {
  if (p.length < 2) return '';
  const m = tangents(p);
  let d = '';
  for (let i = 0; i + 1 < p.length; i++) {
    const h = (p[i + 1].x - p[i].x) / 3;
    d += `C${at({ x: p[i].x + h, y: p[i].y + m[i] * h })} ${at({ x: p[i + 1].x - h, y: p[i + 1].y - m[i + 1] * h })} ${at(p[i + 1])}`;
  }
  return d;
}

/** Path through all points. Points at the same x (standing still) are joined by a vertical line. */
function linePath(p: readonly XY[]): string {
  let d = `M${at(p[0])}`;
  let from = 0;
  for (let i = 1; i <= p.length; i++) {
    if (i < p.length && p[i].x > p[i - 1].x) continue;
    d += curve(p.slice(from, i));
    if (i < p.length) d += `L${at(p[i])}`;
    from = i;
  }
  return d;
}

/**
 * Draws a gap series in a width × height box: x is route progress from 0 to `xMax` (m), y the gap from
 * −scale (bottom) to +scale (top) with the ghost line in the middle. Unreadable points are left out. The area
 * runs on level with the latest point for `tail` pt, to whatever stands beside the plot. `peakRoom` (pt) is for a
 * gapTrail: its furthest points can lie right beside a regular one.
 */
export function gapGeometry({
  points,
  width,
  height,
  scale,
  xMax,
  inset = NO_INSET,
  tail = 0,
  peakRoom = 0,
}: {
  points: readonly GapPoint[];
  width: number;
  height: number;
  scale: number;
  xMax: number;
  inset?: PlotInset;
  tail?: number;
  peakRoom?: number;
}): GapGeometry {
  const w = Math.max(0, width - inset.left - inset.right);
  const half = Math.max(0, height - inset.top - inset.bottom) / 2;
  const zeroY = inset.top + half;
  const x = (d: number) => inset.left + (xMax > 0 ? clamp(d / xMax, 0, 1) : 1) * w;
  const y = (advantage: number) => zeroY - (scale > 0 ? clamp(advantage / scale, -1, 1) : 0) * half;

  const xy: XY[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.d) || !Number.isFinite(p.advantage)) continue;
    // rounding first keeps "the same x" exact; a step backwards stays where it was
    const px = round(x(p.d));
    xy.push({ x: xy.length > 0 ? Math.max(xy[xy.length - 1].x, px) : px, y: round(y(p.advantage)) });
  }
  const last = xy.length > 0 ? xy[xy.length - 1] : null;
  if (!last || xy.length < 2) return { line: '', area: '', zeroY, last, x, y };
  const line = linePath(clearPeaks(xy, peakRoom));
  const end = last.x + tail;
  const level = tail > 0 ? `L${at({ x: end, y: last.y })}` : '';
  const area = `M${at({ x: xy[0].x, y: zeroY })}L${line.slice(1)}${level}L${at({ x: end, y: zeroY })}Z`;
  return { line, area, zeroY, last, x, y };
}

/** Most a point moves (s) when its wobble is evened out: about the noise of a GPS position. */
const WOBBLE_SEC = 1;
const WOBBLE_PASSES = 3;

/**
 * The series without GPS wobble, for drawing: each gap is averaged with its neighbours but moves by at most
 * a second, so spikes and stops keep their shape. The first and latest gaps stay exact.
 */
export function steady(points: readonly GapPoint[]): readonly GapPoint[] {
  let a = points.map((p) => p.advantage);
  for (let pass = 0; pass < WOBBLE_PASSES; pass++) {
    a = a.map((v, i) => (i === 0 || i === a.length - 1 ? v : (a[i - 1] + 2 * v + a[i + 1]) / 4));
  }
  return points.map((p, i) => ({ d: p.d, advantage: clamp(a[i], p.advantage - WOBBLE_SEC, p.advantage + WOBBLE_SEC) }));
}

/** Half-range as a label: "30 s", "2 min". */
export const scaleLabel = (scale: number) => (scale < 60 ? `${scale} s` : `${scale / 60} min`);

const KM_STEPS = [1, 2, 5, 10, 20, 50, 100];
/** Room (pt) a kilometre label needs: "9" beside "10 km", in large text. */
const KM_ROOM = 34;

/** Kilometre marks (m) for a route of `length` m drawn `width` pt wide, as close together as labels fit. */
export function kmTicks(length: number, width: number): number[] {
  const step = KM_STEPS.find((k) => ((k * 1000) / length) * width >= KM_ROOM);
  if (step === undefined || !(length > 0)) return [];
  const out: number[] = [];
  for (let d = step * 1000; d <= length; d += step * 1000) out.push(d);
  return out;
}
