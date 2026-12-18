/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import {
  ClimbTracker,
  CueEngine,
  RunSession,
  buildRouteFromRecording,
  climbBests,
  climbTimes,
  makeRoute,
  simulateRun,
  toEvents,
  twoHills,
  type Climb,
  type TimeProfile,
} from '../index';

const climb = (startD: number, endD: number): Climb => ({ startD, endD, gain: 20, avgGrade: 0.1, maxGrade: 0.12 });

describe('climbTimes / climbBests', () => {
  const profile: TimeProfile = { d: [0, 100, 300, 500], t: [0, 30, 120, 180] };

  it('times each climb from its start to its top on the profile', () => {
    expect(climbTimes(profile, [climb(100, 300), climb(300, 500)])).toEqual([90, 60]);
  });

  it('is null for a climb the profile does not reach the top of', () => {
    expect(climbTimes({ d: [0, 200], t: [0, 60] }, [climb(100, 300)])).toEqual([null]);
  });

  it('keeps the fastest time per climb across runs', () => {
    const faster: TimeProfile = { d: [0, 100, 300, 500], t: [0, 32, 110, 200] };
    expect(climbBests([profile, faster, { d: [0, 150], t: [0, 40] }], [climb(100, 300), climb(300, 500)])).toEqual([78, 60]);
  });
});

describe('ClimbTracker', () => {
  it('interpolates entry and top crossings and compares with the previous best', () => {
    const t = new ClimbTracker([climb(100, 300)], [70]);
    expect(t.update(0, 0, 50, 10)).toEqual([]);
    expect(t.update(50, 10, 150, 30)).toEqual([]); // enters at 100 m → 20 s
    const [done] = t.update(150, 30, 350, 80); // top at 300 m → 30 + (150/200)·50 = 67.5 s
    expect(done).toMatchObject({ index: 0, sec: 47.5, bestSec: 70, isBest: true });
  });

  it('a first attempt has no best and is not a "best"', () => {
    const t = new ClimbTracker([climb(100, 300)]);
    t.update(0, 0, 0, 0);
    t.update(0, 0, 400, 100);
    expect(t.results()[0]).toMatchObject({ bestSec: null, isBest: false });
  });

  it('does not time a climb the run started part-way up', () => {
    const t = new ClimbTracker([climb(100, 300)], [70]);
    expect(t.update(150, 0, 150, 0)).toEqual([]); // first matched sample already on the climb
    expect(t.update(150, 0, 350, 40)).toEqual([]);
    expect(t.results()).toEqual([]);
  });

  it('times a climb from the route start, from run time 0 like the time profile', () => {
    const t = new ClimbTracker([climb(0, 300), climb(4, 200), climb(10, 400)], [120, null, null]);
    // first matched sample 4 m in at 2 s: climbs starting at or before it are entered on the way from (0, 0)
    expect(t.update(4, 2, 4, 2)).toEqual([]);
    t.update(4, 2, 150, 60); // crosses the third climb's start at 10 m
    const done = t.update(150, 60, 400, 160);
    expect(done.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(done[0]).toMatchObject({ sec: 120, bestSec: 120, isBest: false }); // 0 s → 300 m at 60 + 150/250·100 s
    expect(done[1].sec).toBeCloseTo(78, 6); // 2 s → 200 m at 80 s
    expect(done[2].sec).toBeCloseTo(160 - (2 + (6 / 146) * 58), 6); // crossed 10 m in the second step
    // a first sample at progress 0 enters a climb from 0 at 0 s
    const z = new ClimbTracker([climb(0, 100)]);
    z.update(0, 0, 0, 0);
    expect(z.update(0, 0, 100, 40)).toMatchObject([{ index: 0, sec: 40 }]);
  });

  it('times several climbs crossed in one step (after a GPS gap)', () => {
    const t = new ClimbTracker([climb(100, 200), climb(300, 400)], [null, null]);
    t.update(0, 0, 0, 0);
    expect(t.update(0, 0, 500, 100).map((r) => r.index)).toEqual([0, 1]);
  });
});

describe('hill segment bests end-to-end', () => {
  const L = 2400;
  const shape = makeRoute('loop', { length: L, elevation: twoHills(L) });
  const hill1 = (d: number) => d > 0.25 * L && d < 0.25 * L + 200;
  const hill2 = (d: number) => d > 0.65 * L && d < 0.65 * L + 200;
  const record = toEvents(simulateRun(shape, { speed: (d) => (hill1(d) || hill2(d) ? 2.0 : 3.0), startMs: 0, seed: 21 }).fixes);
  const ref = buildRouteFromRecording(record);
  const bests = climbBests([ref.profile], ref.climbs);

  it('the recorded route has two climbs with reference times', () => {
    expect(ref.climbs).toHaveLength(2);
    expect(bests.every((b) => b !== null && b > 60)).toBe(true);
  });

  it('beating the best on hill 1 but not hill 2 announces "Best on this hill" exactly once', () => {
    const fixes = simulateRun(shape, { speed: (d) => (hill1(d) ? 2.6 : hill2(d) ? 1.7 : 3.0), startMs: 9_000_000, seed: 22 }).fixes;
    const s = new RunSession({ mode: 'route', route: { geometry: ref.geometry, climbs: ref.climbs }, reference: ref.profile, climbBests: bests });
    const cues = new CueEngine();
    const heard: string[] = [];
    s.apply({ type: 'start', t: fixes[0].t });
    let sawHillBest = false;
    for (const f of fixes) {
      s.apply({ type: 'fix', fix: f });
      const snap = s.snapshot();
      if (snap.route?.upcomingClimb && snap.route.upcomingClimb.bestSec !== null) sawHillBest = true;
      for (const c of cues.evaluate(snap)) heard.push(`${c.kind}:${c.text}`);
    }
    s.apply({ type: 'finish', t: fixes[fixes.length - 1].t });
    const climbs = s.summary().route?.climbs ?? [];
    expect(climbs.map((c) => c.isBest)).toEqual([true, false]);
    expect(climbs[0].sec).toBeLessThan(bests[0]!);
    expect(climbs[1].sec).toBeGreaterThan(bests[1]!);
    expect(heard.filter((h) => h.startsWith('climbBest'))).toHaveLength(1);
    expect(heard.find((h) => h.startsWith('climbBest'))).toMatch(/^climbBest:Best on this hill\. 1 minute \d+ seconds?, \d+ seconds? faster\.$/);
    expect(sawHillBest).toBe(true);
    expect(heard.filter((h) => h.startsWith('hillAhead')).every((h) => / Best \d/.test(h))).toBe(true);
  });

  it('a hill from the very start of the route is timed in the run, as History times it', () => {
    const uphill = makeRoute('straight', { length: 1500, elevation: (d) => Math.min(d, 300) * 0.08 });
    const speed = (fast: number) => (_d: number, g: number) => (g > 0.03 ? fast : 3.2);
    const rec = buildRouteFromRecording(toEvents(simulateRun(uphill, { speed: speed(2.2), startMs: 0, seed: 7 }).fixes));
    expect(rec.climbs).toHaveLength(1);
    expect(rec.climbs[0].startD).toBe(0);
    const best = climbBests([rec.profile], rec.climbs);
    for (const seed of [1, 2, 3, 4]) {
      const fixes = simulateRun(uphill, { speed: speed(2.6), startMs: 9_000_000, seed }).fixes;
      const route = { geometry: rec.geometry, climbs: rec.climbs };
      const sum = RunSession.replay({ mode: 'route', route, reference: rec.profile, climbBests: best }, toEvents(fixes)).summary();
      const timed = sum.route!.climbs?.[0];
      expect(timed).toMatchObject({ index: 0, isBest: true });
      expect(timed!.sec).toBeCloseTo(climbTimes(sum.route!.profile, rec.climbs)[0]!, 6);
    }
  });

  it('without earlier bests (first run on a route) nothing is announced as a best', () => {
    const fixes = simulateRun(shape, { speed: () => 3.2, startMs: 9_000_000, seed: 23 }).fixes;
    const s = RunSession.replay({ mode: 'route', route: { geometry: ref.geometry, climbs: ref.climbs }, reference: ref.profile }, toEvents(fixes));
    expect((s.summary().route?.climbs ?? []).every((c) => !c.isBest && c.bestSec === null)).toBe(true);
  });
});
