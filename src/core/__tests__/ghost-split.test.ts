/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import {
  MAX_NEGATIVE_SPLIT,
  RunSession,
  buildRouteFromRecording,
  finishTime,
  ghostProfile,
  makeProfile,
  makeRoute,
  scaleProfile,
  simulateRun,
  timeAt,
  toEvents,
  type LiveSnapshot,
  type TimeProfile,
} from '../index';

/** Evenly paced 5 km in 30:00, sampled every 10 m. */
const EVEN: TimeProfile = makeProfile(
  Array.from({ length: 500 }, (_, i) => (i + 1) * 10),
  Array.from({ length: 500 }, (_, i) => (i + 1) * 3.6),
  5000,
);

/** Halves of a profile (s). */
function halves(p: TimeProfile): [number, number] {
  const mid = timeAt(p, p.d[p.d.length - 1] / 2);
  return [mid, finishTime(p) - mid];
}

describe('ghostProfile', () => {
  it('without a negative split is exactly the evenly scaled ghost', () => {
    expect(ghostProfile(EVEN, 1700)).toEqual(scaleProfile(EVEN, 1700));
    expect(ghostProfile(EVEN, 1700, 0)).toEqual(scaleProfile(EVEN, 1700));
  });

  it('starts at 0, finishes exactly at the target and never goes back in time', () => {
    const g = ghostProfile(EVEN, 1700, 4);
    expect(g.t[0]).toBe(0);
    expect(finishTime(g)).toBe(1700);
    expect(g.d).toEqual(EVEN.d);
    for (let i = 1; i < g.t.length; i++) expect(g.t[i]).toBeGreaterThanOrEqual(g.t[i - 1]);
  });

  it.each([1, 3, 6])('a %d%% negative split makes an even reference’s second half that much faster', (pct) => {
    const [first, second] = halves(ghostProfile(EVEN, 1700, pct));
    expect(first / second).toBeCloseTo(1 + pct / 100, 6);
    expect(first + second).toBeCloseTo(1700, 6);
  });

  it('starts slower and finishes faster than the even ghost, and pace changes smoothly', () => {
    const even = scaleProfile(EVEN, 1700);
    const neg = ghostProfile(EVEN, 1700, 4);
    const pace = (p: TimeProfile, d: number) => timeAt(p, d + 10) - timeAt(p, d); // s per 10 m
    expect(pace(neg, 0)).toBeGreaterThan(pace(even, 0));
    expect(pace(neg, 4980)).toBeLessThan(pace(even, 4980));
    for (let d = 10; d < 4990; d += 10) expect(Math.abs(pace(neg, d) - pace(neg, d - 10))).toBeLessThan(0.002);
    // behind the even ghost all the way, so it never asks for a faster start
    for (let d = 100; d < 5000; d += 100) expect(timeAt(neg, d)).toBeGreaterThanOrEqual(timeAt(even, d) - 1e-9);
  });

  it('keeps the reference’s pacing on a hill', () => {
    // 5 km with a slow hill from 2.0 to 2.5 km (4:48/km on the flat, 7:12/km up the hill)
    const d = Array.from({ length: 500 }, (_, i) => (i + 1) * 10);
    let t = 0;
    const ts = d.map((x) => (t += x > 2000 && x <= 2500 ? 4.32 : 2.88));
    const ref = makeProfile(d, ts, 5000);
    const g = ghostProfile(ref, finishTime(ref) - 60, 3);
    const pace = (p: TimeProfile, a: number, b: number) => (timeAt(p, b) - timeAt(p, a)) / (b - a);
    const ratio = (p: TimeProfile) => pace(p, 2100, 2400) / pace(p, 1700, 2000);
    expect(ratio(g)).toBeGreaterThan(1.4);
    expect(ratio(g)).toBeCloseTo(ratio(ref), 1);
  });

  it(`caps the split at ${MAX_NEGATIVE_SPLIT}%`, () => {
    expect(ghostProfile(EVEN, 1700, 50)).toEqual(ghostProfile(EVEN, 1700, MAX_NEGATIVE_SPLIT));
  });
});

describe('a negative-split ghost in a run', () => {
  const shape = makeRoute('straight', { length: 2000 });
  const ref = buildRouteFromRecording(toEvents(simulateRun(shape, { speed: () => 3, startMs: 0, seed: 40 }).fixes));
  const route = { geometry: ref.geometry, climbs: ref.climbs };
  const target = Math.round(finishTime(ref.profile)) - 30;
  // a runner who holds the target's average pace from start to finish
  const events = toEvents(simulateRun(shape, { speed: () => 2000 / target, startMs: 1_800_000_000_000, seed: 41 }).fixes);

  function snapshots(negativeSplitPercent: number): LiveSnapshot[] {
    const s = new RunSession({ mode: 'route', route, reference: ref.profile, targetFinishSec: target, negativeSplitPercent });
    return events.map((e) => {
      s.apply(e);
      return s.snapshot();
    });
  }
  const atHalfway = (snaps: LiveSnapshot[]) => snaps.find((x) => x.route && x.route.reliable && x.route.progress >= 1000)!.route!.ghost!.advantage;

  it('an even runner is ahead of a negative-split ghost at halfway and level with it at the finish', () => {
    const even = snapshots(0);
    const neg = snapshots(4);
    expect(Math.abs(atHalfway(even))).toBeLessThan(4);
    // the ghost's first half is ≈ target / 2 × (1 + a/2) with a = 0.08 / 2.04: ≈ 6 s slower than even
    expect(atHalfway(neg) - atHalfway(even)).toBeGreaterThan(4);
    expect(atHalfway(neg) - atHalfway(even)).toBeLessThan(8);
    const last = neg[neg.length - 1].route!;
    expect(last.ghost!.targetFinishSec).toBe(target);
    expect(Math.abs(last.ghost!.advantage)).toBeLessThan(4);
  });

  it('splits use the negative-split ghost', () => {
    const s = RunSession.replay({ mode: 'route', route, reference: ref.profile, targetFinishSec: target, negativeSplitPercent: 4 }, events);
    const splits = s.summary().route!.splits;
    expect(splits.length).toBeGreaterThan(2);
    const perMetre = splits.map((sp, i) => sp.targetSplit / (sp.d - (i > 0 ? splits[i - 1].d : 0)));
    // the reference has GPS noise, so compare the start and the end rather than every split
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const h = Math.floor(perMetre.length / 2);
    expect(mean(perMetre.slice(0, h)) / mean(perMetre.slice(-h))).toBeGreaterThan(1.02);
  });
});
