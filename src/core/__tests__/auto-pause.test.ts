/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import {
  AUTO_PAUSE_CONFIRM_SEC,
  AutoPause,
  CueEngine,
  RunSession,
  buildRouteFromRecording,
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
