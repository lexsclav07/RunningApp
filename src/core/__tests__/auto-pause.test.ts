/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import {
  AUTO_PAUSE_CONFIRM_SEC,
  AutoPause,
  CueEngine,
  RunSession,
  buildRouteFromRecording,
  climbBests,
  makeRoute,
  simulateRun,
  toEvents,
  toLiveActivityPayload,
  type SessionConfig,
  type SessionEvent,
} from '../index';

const shape = makeRoute('straight', { length: 2000 });
const T0 = 1_800_000_000_000;

/** Runs `events` through a session, ticking at every event; returns the session and its snapshots. */
function run(config: SessionConfig, events: SessionEvent[]) {
  const s = new RunSession(config);
  const snaps = [];
  for (const e of events) {
    s.apply(e);
    snaps.push(s.snapshot());
  }
  return { s, snaps };
}

describe('AutoPause detector', () => {
  it('pauses after the confirmation time below walking speed and resumes on moving again', () => {
    const a = new AutoPause();
    expect(a.observe(0, 3)).toBeNull();
    expect(a.observe(1000, 0.2)).toBeNull(); // slowing: pending
    expect(a.observe(2000, 0.1)).toBeNull();
    expect(a.observe(1000 + AUTO_PAUSE_CONFIRM_SEC * 1000, 0.1)).toBe('paused');
    expect(a.paused).toBe(true);
    expect(a.observe(40_000, 0.3)).toBeNull();
    expect(a.observe(41_000, 2.5)).toBe('resumed'); // the stop ends at the last stopped fix (40 s)
    expect(a.pausedMsAt(100_000)).toBe(40_000 - 3_000);
  });

  it('a brief slow-down shorter than the confirmation never pauses', () => {
    const a = new AutoPause();
    a.observe(0, 3);
    a.observe(1000, 0.5);
    expect(a.observe(2000, 2.8)).toBeNull();
    expect(a.pausedMsAt(10_000)).toBe(0);
  });

  it('resumes on 3 fixes in a row at a slow walk (≥ 0.7 m/s); the stop ends at the fix before them', () => {
    const a = new AutoPause();
    a.observe(0, 3);
    a.observe(1000, 0.2);
    expect(a.observe(3000, 0.1)).toBe('paused');
    a.observe(10_000, 0.1);
    // two walking fixes, then standing again: still paused (Doppler jitter while standing)
    expect(a.observe(11_000, 0.8)).toBeNull();
    expect(a.observe(12_000, 0.9)).toBeNull();
    expect(a.observe(13_000, 0.3)).toBeNull();
    expect(a.paused).toBe(true);
    expect(a.observe(14_000, 0.8)).toBeNull();
    expect(a.observe(15_000, null)).toBeNull(); // no speed: neither breaks nor extends the streak
    expect(a.observe(16_000, 0.8)).toBeNull();
    expect(a.observe(17_000, 0.9)).toBe('resumed');
    expect(a.paused).toBe(false);
    expect(a.spansUntil(100_000)).toEqual([{ start: 3000, end: 13_000 }]);
  });

  it('a fast fix after a slow-walk streak ends the stop where the walking began', () => {
    const a = new AutoPause();
    a.observe(0, 3);
    a.observe(1000, 0.2);
    a.observe(3000, 0.1);
    a.observe(9000, 0.1);
    a.observe(10_000, 0.9);
    expect(a.observe(11_000, 1.5)).toBe('resumed');
    expect(a.spansUntil(100_000)).toEqual([{ start: 3000, end: 9000 }]);
  });

  it('ignores fixes without a Doppler speed', () => {
    const a = new AutoPause();
    a.observe(0, 0.1);
    a.observe(5000, null);
    a.observe(6000, -1);
    expect(a.paused).toBe(false);
  });
});

describe('auto-pause in a run', () => {
  const stop = { atSec: 300, durationSec: 60 };
  const stopped = simulateRun(shape, { speed: () => 3, startMs: T0, seed: 31, stops: [stop] }).fixes;
  const events = toEvents(stopped);

  it('a 60 s stop at a traffic light is left out of run time, except the ~2 s it takes to notice', () => {
    const on = run({ mode: 'record', autoPause: true }, events).s.summary();
    const off = run({ mode: 'record' }, events).s.summary();
    expect(off.runSec - on.runSec).toBeGreaterThan(stop.durationSec - AUTO_PAUSE_CONFIRM_SEC - 2);
    expect(off.runSec - on.runSec).toBeLessThanOrEqual(stop.durationSec);
    expect(on.autoPausedSec).toBeCloseTo(off.runSec - on.runSec, 6);
    expect(off.autoPausedSec).toBeUndefined();
    expect(on.wallSec).toBeCloseTo(off.wallSec, 6);
  });

  it('a stop no longer shows as falling behind a reference that did not stop', () => {
    const ref = buildRouteFromRecording(toEvents(simulateRun(shape, { speed: () => 3, startMs: 0, seed: 30 }).fixes));
    const route = { geometry: ref.geometry, climbs: ref.climbs };
    const on = run({ mode: 'route', route, reference: ref.profile, autoPause: true }, events).s.summary().route!;
    const off = run({ mode: 'route', route, reference: ref.profile }, events).s.summary().route!;
    expect(off.baselineFinalAdvantage!).toBeLessThan(-50);
    expect(Math.abs(on.baselineFinalAdvantage!)).toBeLessThan(AUTO_PAUSE_CONFIRM_SEC + 3);
  });

  it('shows auto-paused (and no pace) during the stop, and run time never goes backwards', () => {
    const { s, snaps } = run({ mode: 'record', autoPause: true }, events);
    const during = snaps.filter((x, i) => {
      const t = events[i].type === 'fix' ? (events[i] as { fix: { t: number } }).fix.t : 0;
      return t > T0 + (stop.atSec + 10) * 1000 && t < T0 + (stop.atSec + stop.durationSec - 5) * 1000;
    });
    expect(during.length).toBeGreaterThan(30);
    expect(during.every((x) => x.autoPaused && x.paceSecPerKm === null)).toBe(true);
    expect(new Set(during.map((x) => x.runSec.toFixed(3))).size).toBe(1); // frozen
    for (let i = 1; i < snaps.length; i++) expect(snaps[i].runSec).toBeGreaterThanOrEqual(snaps[i - 1].runSec);
    // ticking through the stop does not move the clock either
    expect(s.snapshot().autoPaused).toBe(false);
  });

  it('walking up a hill (1.3 m/s) never auto-pauses', () => {
    const walk = toEvents(simulateRun(shape, { speed: (d) => (d > 800 && d < 1000 ? 1.3 : 3), startMs: T0, seed: 32 }).fixes);
    expect(run({ mode: 'record', autoPause: true }, walk).s.summary().autoPausedSec).toBe(0);
  });

  it('a short stop at the foot of a hill, then walking up at 0.8–1.0 m/s, counts as run time and sets no hill best', () => {
    // flat to 600 m, a 10 % climb to 830 m, flat after; the route's recording ran up it at 2 m/s
    const ele = (d: number) => (d < 600 ? 0 : d < 830 ? (d - 600) * 0.1 : 23);
    const hill = makeRoute('straight', { length: 2000, elevation: ele });
    const speed = (up: number) => (d: number) => (d >= 600 && d < 830 ? up : 3);
    const rec = simulateRun(hill, { speed: speed(2), startMs: T0, noiseM: 3, seed: 7 });
    const ref = buildRouteFromRecording(toEvents(rec.fixes), { autoPause: true });
    expect(ref.climbs).toHaveLength(1);
    const route = { geometry: ref.geometry, climbs: ref.climbs };
    const bests = climbBests([ref.profile], ref.climbs);
    for (const walk of [0.8, 0.9, 1.0]) {
      for (const seed of [1, 2]) {
        // 600 m at 3 m/s: stands 6 s at the foot of the climb, then walks up
        const fixes = simulateRun(hill, { speed: speed(walk), startMs: T0, noiseM: 3, seed, stops: [{ atSec: 200, durationSec: 6 }] }).fixes;
        const sum = run({ mode: 'route', route, reference: ref.profile, autoPause: true, climbBests: bests }, toEvents(fixes)).s.summary();
        expect(sum.autoPausedSec!).toBeLessThanOrEqual(15); // the stop, not the walk
        const climb = sum.route!.climbs?.[0];
        expect(climb).toBeDefined();
        expect(Math.abs(climb!.sec - 230 / walk)).toBeLessThan(0.1 * (230 / walk));
        expect(climb!.isBest).toBe(false);
      }
    }
  });

  it('a manual pause during an auto-pause is not counted twice', () => {
    const pauseAt = T0 + (stop.atSec + 20) * 1000;
    const withManual = toEvents(stopped, { pauses: [{ fromMs: pauseAt, toMs: pauseAt + 30_000 }] });
    const on = run({ mode: 'record', autoPause: true }, withManual).s.summary();
    const off = run({ mode: 'record' }, withManual).s.summary();
    // manual pause covers 30 s of the stop; auto-pause adds only the rest of the stop, less one
    // confirmation before the manual pause and another after the manual resume (detection restarts)
    expect(off.runSec - on.runSec).toBeGreaterThan(stop.durationSec - 30 - 2 * AUTO_PAUSE_CONFIRM_SEC - 2);
    expect(off.runSec - on.runSec).toBeLessThanOrEqual(stop.durationSec - 30 + 1);
    expect(on.runSec + on.autoPausedSec! + 30).toBeCloseTo(on.wallSec, 0);
  });

  it('replays exactly', () => {
    const live = run({ mode: 'record', autoPause: true }, events).s;
    expect(RunSession.replay({ mode: 'record', autoPause: true }, events).summary()).toEqual(live.summary());
  });

  it('announces "Paused." and "Resumed." once per stop, and freezes the Lock Screen timer', () => {
    const { snaps } = run({ mode: 'record', autoPause: true }, events);
    const cues = new CueEngine();
    const heard = snaps.flatMap((x) => cues.evaluate(x)).map((c) => c.text);
    expect(heard.filter((t) => t === 'Paused.')).toHaveLength(1);
    expect(heard.filter((t) => t === 'Resumed.')).toHaveLength(1);
    const paused = snaps.find((x) => x.autoPaused)!;
    const p = toLiveActivityPayload(paused, 'R');
    expect(p.pausedAtMs).not.toBeNull();
    expect((p.pausedAtMs! - p.startedAtMs) / 1000).toBeCloseTo(paused.runSec, 2);
  });
});
