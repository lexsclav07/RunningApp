/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import {
  CueEngine,
  KmSplitTracker,
  RunSession,
  bestEfforts,
  buildRouteFromRecording,
  makeRoute,
  personalRecords,
  recordsSetBy,
  simulateRun,
  toEvents,
  type RecordRun,
} from '../index';

/** Samples every `dt` s of a runner whose speed (m/s) depends on distance. */
function track(totalM: number, speed: (d: number) => number, dt = 1, t0 = 0) {
  const d = [0];
  const t = [t0];
  while (d[d.length - 1] < totalM) {
    const x = d[d.length - 1];
    d.push(Math.min(totalM, x + speed(x) * dt));
    t.push(t[t.length - 1] + dt);
  }
  return { d, t };
}

describe('bestEfforts', () => {
  it('finds the fastest window for each distance the run covered', () => {
    const { d, t } = track(6000, () => 4);
    const e = bestEfforts(d, t);
    expect(e.map((x) => x.distance)).toEqual([1000, 5000]);
    expect(e[0].sec).toBeCloseTo(250, 6);
    expect(e[1].sec).toBeCloseTo(1250, 6);
  });

  it('finds a fast kilometre in the middle, wherever the samples fall', () => {
    const fastKm = (x: number) => (x >= 2000 && x < 3000 ? 5 : 4);
    for (const dt of [1, 1.7, 3.1]) {
      const { d, t } = track(5000, fastKm, dt, 12);
      // the fastest kilometre is exactly 2–3 km: 200 s (sampling only blurs the edges slightly)
      expect(bestEfforts(d, t, [1000])[0].sec).toBeCloseTo(200, 0);
    }
  });

  it('needs two samples and enough distance', () => {
    expect(bestEfforts([0], [0])).toEqual([]);
    expect(bestEfforts([0, 999], [0, 300], [1000])).toEqual([]);
    expect(bestEfforts([0, 1000], [0, 300], [1000])).toEqual([{ distance: 1000, sec: 300 }]);
  });
});

describe('KmSplitTracker', () => {
  it('interpolates each kilometre crossing, including several in one step', () => {
    const k = new KmSplitTracker();
    expect(k.push(0, 0)).toBe(0);
    expect(k.push(900, 270)).toBe(0);
    expect(k.push(1100, 330)).toBe(1); // 1 km at 300 s
    expect(k.last()).toEqual({ km: 1, splitSec: 300 });
    expect(k.push(3100, 930)).toBe(2); // 2 and 3 km during a GPS gap
    expect(k.splits()).toEqual([300, 300, 300]);
    expect(k.last()).toEqual({ km: 3, splitSec: 300 });
    expect(k.push(3050, 940)).toBe(0); // never goes back
  });
});

describe('personal records', () => {
  const run = (id: string, day: number, distance: number, efforts: [number, number][]): RecordRun => ({
    id,
    startedAt: day * 86_400_000,
    distance,
    efforts: efforts.map(([d, sec]) => ({ distance: d, sec })),
  });
  const a = run('a', 1, 5200, [[1000, 290], [5000, 1550]]);
  const b = run('b', 2, 10300, [[1000, 280], [5000, 1560], [10000, 3200]]);
  const c = run('c', 3, 4000, [[1000, 280]]);

  it('keeps the fastest per distance (earlier run on a tie) and the longest run', () => {
    const r = personalRecords([c, b, a]);
    expect(r.fastest).toEqual([
      { distance: 1000, sec: 280, runId: 'b', startedAt: b.startedAt },
      { distance: 5000, sec: 1550, runId: 'a', startedAt: a.startedAt },
      { distance: 10000, sec: 3200, runId: 'b', startedAt: b.startedAt },
    ]);
    expect(r.longest).toEqual({ distance: 10300, runId: 'b', startedAt: b.startedAt });
    expect(personalRecords([])).toEqual({ fastest: [], longest: null });
  });

  it('says which records a run set at the time', () => {
    expect(recordsSetBy(a, [a, b, c])).toEqual({ distances: [1000, 5000], longest: true }); // the first run
    expect(recordsSetBy(b, [a, b, c])).toEqual({ distances: [1000, 10000], longest: true });
    expect(recordsSetBy(c, [a, b, c])).toEqual({ distances: [], longest: false }); // a tie is not a record
  });
});

describe('kilometres and records in a run', () => {
  const shape = makeRoute('straight', { length: 2400 });
  const events = toEvents(simulateRun(shape, { speed: () => 3, startMs: 1_800_000_000_000, seed: 51 }).fixes);

  it('a recording keeps its kilometre splits and best efforts, and replays to the same', () => {
    const s = RunSession.replay({ mode: 'record' }, events);
    const sum = s.summary();
    expect(sum.kmSplits).toHaveLength(2);
    for (const k of sum.kmSplits!) expect(k).toBeGreaterThan(300);
    for (const k of sum.kmSplits!) expect(k).toBeLessThan(370);
    expect(sum.bestEfforts!.map((e) => e.distance)).toEqual([1000]);
    expect(sum.bestEfforts![0].sec).toBeLessThanOrEqual(Math.min(...sum.kmSplits!) + 1e-9);
    expect(s.snapshot().lastKm).toEqual({ km: 2, splitSec: sum.kmSplits![1] });
    expect(RunSession.replay({ mode: 'record' }, events).summary()).toEqual(sum);
  });

  it('announces each kilometre while recording a new route', () => {
    const s = new RunSession({ mode: 'record' });
    const cues = new CueEngine();
    const heard: string[] = [];
    for (const e of events) {
      s.apply(e);
      heard.push(...cues.evaluate(s.snapshot()).filter((c) => c.kind === 'kilometre').map((c) => c.text));
    }
    expect(heard).toHaveLength(2);
    expect(heard[0]).toMatch(/^Kilometre 1\. 5 minutes \d+ seconds?\.$/);
    expect(heard[1]).toMatch(/^Kilometre 2\. /);
  });

  it('says "New best on this route" only when the finish beats the previous best', () => {
    const ref = buildRouteFromRecording(toEvents(simulateRun(shape, { speed: () => 2.9, startMs: 0, seed: 52 }).fixes));
    const route = { geometry: ref.geometry, climbs: ref.climbs };
    const finish = (routeBestSec: number | null) => {
      const s = new RunSession({ mode: 'route', route, reference: ref.profile, routeBestSec });
      const cues = new CueEngine();
      const said: string[] = [];
      for (const e of events) {
        s.apply(e);
        said.push(...cues.evaluate(s.snapshot()).filter((c) => c.kind === 'routeComplete').map((c) => c.text));
      }
      return { said, summary: s.summary().route! };
    };
    const faster = finish(900);
    expect(faster.said).toHaveLength(1);
    expect(faster.said[0]).toMatch(/New best on this route, \d+ (minute|second)/);
    expect(faster.summary.previousBestSec).toBe(900);
    expect(finish(600).said[0]).not.toMatch(/New best/);
    expect(finish(null).said[0]).not.toMatch(/New best/);
  });
});
