/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import { gapScale, gapTrail, TRAIL_POINTS, type GapPoint } from '../gap';

/** n points 2.5 m apart, the gap swinging ±20 s. */
const wavy = (n: number): GapPoint[] => Array.from({ length: n }, (_, i) => ({ d: i * 2.5, advantage: 20 * Math.sin(i / 90) }));

describe('gapTrail', () => {
  it('is empty without points and keeps a single one', () => {
    expect(gapTrail([])).toEqual({ points: [], maxAhead: 0, maxBehind: 0 });
    expect(gapTrail([{ d: 12, advantage: -3 }])).toEqual({ points: [{ d: 12, advantage: -3 }], maxAhead: 0, maxBehind: 3 });
  });

  it('keeps every point of a short series', () => {
    const series = wavy(TRAIL_POINTS);
    expect(gapTrail(series).points).toEqual(series);
  });

  it('a four-hour run: at most 160 points, in order, with both ends and one-sample spikes', () => {
    const series = wavy(14_400);
    series[7001] = { ...series[7001], advantage: 90 };
    series[9003] = { ...series[9003], advantage: -40 };
    const trail = gapTrail(series);
    const { points } = trail;
    expect(TRAIL_POINTS).toBe(160);
    expect(points.length).toBeLessThanOrEqual(TRAIL_POINTS);
    expect(points.length).toBeGreaterThan(TRAIL_POINTS / 3);
    expect(points[0]).toEqual(series[0]);
    expect(points[points.length - 1]).toEqual(series[14_399]);
    expect(points).toContainEqual(series[7001]);
    expect(points).toContainEqual(series[9003]);
    expect(trail.maxAhead).toBe(90);
    expect(trail.maxBehind).toBe(40);
    for (let i = 1; i < points.length; i++) expect(points[i].d).toBeGreaterThan(points[i - 1].d);
  });

  it('sampled points stay put as the run grows', () => {
    // all but the latest point and the extremes, which may come and go
    const settled = (n: number) => {
      const { points, maxAhead, maxBehind } = gapTrail(wavy(n));
      return points.slice(0, -1).filter((p) => p.advantage !== maxAhead && p.advantage !== -maxBehind);
    };
    const at1000 = settled(1000);
    const at1001 = settled(1001);
    const at1002 = settled(1002);
    expect(at1000.length).toBeGreaterThan(100);
    expect(at1001.slice(0, at1000.length)).toEqual(at1000);
    expect(at1002.slice(0, at1001.length)).toEqual(at1001);
  });

  it('each thinning only drops points: nothing new is sampled behind the latest one', () => {
    // long enough for several thinnings
    const series = wavy(3000);
    let before = new Set<number>();
    let thinnings = 0;
    for (let n = 1; n <= series.length; n++) {
      const { points, maxAhead, maxBehind } = gapTrail(series.slice(0, n));
      const added = points.slice(0, -1).filter((p) => !before.has(p.d) && p.advantage !== maxAhead && p.advantage !== -maxBehind);
      expect({ n, added }).toEqual({ n, added: [] });
      // an extreme or the latest point leaving drops a few at most
      if (points.length < before.size - 10) thinnings++;
      before = new Set(points.map((p) => p.d));
    }
    expect(thinnings).toBe(5);
  });

  it('never exceeds the limit at any length, nor goes back to a finer sampling', () => {
    const series = wavy(1500);
    let step = 0;
    for (let n = 1; n <= series.length; n++) {
      const { points } = gapTrail(series.slice(0, n), 40);
      expect(points.length).toBeLessThanOrEqual(40);
      expect(points[points.length - 1]).toEqual(series[n - 1]);
      // the widest spacing is the sampling step
      const widest = points.reduce((w, p, i) => (i === 0 ? 0 : Math.max(w, p.d - points[i - 1].d)), 0);
      expect(widest).toBeGreaterThanOrEqual(step);
      step = widest;
    }
  });

  it('a run ahead (or behind) throughout has no extreme on the other side', () => {
    const ahead = [4, 9, 6].map((advantage, i) => ({ d: i * 3, advantage }));
    expect(gapTrail(ahead)).toMatchObject({ maxAhead: 9, maxBehind: 0 });
    const behind = ahead.map((p) => ({ ...p, advantage: -p.advantage }));
    expect(gapTrail(behind)).toMatchObject({ maxAhead: 0, maxBehind: 9 });
  });

  it('leaves the series alone', () => {
    const series = wavy(500);
    const trail = gapTrail(series);
    trail.points[0].advantage = 999;
    expect(series).toEqual(wavy(500));
  });
});

describe('gapScale', () => {
  const none = { maxAhead: 0, maxBehind: 0 };

  it('is the smallest step with 25 % to spare over the furthest gap on either side', () => {
    expect(gapScale(none)).toBe(10);
    expect(gapScale({ maxAhead: 8, maxBehind: 0 })).toBe(10);
    expect(gapScale({ maxAhead: 8.1, maxBehind: 0 })).toBe(20);
    expect(gapScale({ maxAhead: 48, maxBehind: 5 })).toBe(60);
    expect(gapScale({ maxAhead: 5, maxBehind: 100 })).toBe(300);
  });

  it('stops at the largest step', () => {
    expect(gapScale({ maxAhead: 900, maxBehind: 0 })).toBe(600);
  });

  it('also makes room for the gap now, on either side', () => {
    expect(gapScale(none, 30)).toBe(60);
    expect(gapScale(none, -30)).toBe(60);
    expect(gapScale({ maxAhead: 48, maxBehind: 0 }, 3)).toBe(60);
    expect(gapScale(none, null)).toBe(10);
  });
});
