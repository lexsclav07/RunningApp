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

  it('without earlier bests (first run on a route) nothing is announced as a best', () => {
    const fixes = simulateRun(shape, { speed: () => 3.2, startMs: 9_000_000, seed: 23 }).fixes;
    const s = RunSession.replay({ mode: 'route', route: { geometry: ref.geometry, climbs: ref.climbs }, reference: ref.profile }, toEvents(fixes));
    expect((s.summary().route?.climbs ?? []).every((c) => !c.isBest && c.bestSec === null)).toBe(true);
  });
});
