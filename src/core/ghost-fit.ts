/**
 * When a friend's run counts as a run of your route. Replaying any run against a route gives a profile,
 * but "completed" alone lets bogus runs through: while off route the matcher's window keeps widening,
 * and a loop's finish is at its start, so a loop run backwards, half a loop and back, or a shortcut all
 * "complete" it. And nothing counts as off route while the matcher acquires, so a run that began far
 * before the start would race as a ghost standing at the start. The fit rule closes both.
 */
import { RunSession } from './session';
import type { Climb, RouteGeometry, RunSummary, SessionEvent, TimeProfile } from './types';

export const GHOST_FIT = {
  /** Most time off route (s). Honest runs with 20–180 s GPS gaps have 0 s; the bogus shapes have minutes. */
  maxOffRouteSec: 60,
  /** Most distance (m) run before the first reading on the route, past that reading's progress. */
  maxLeadInM: 100,
  /** Fastest average speed over the route (m/s), the matcher's maxSpeed. */
  maxSpeed: 7,
} as const;

/** Shortest run (m) that can be raced Anywhere: below it GPS start jitter and distance bias are the race. */
export const ANYWHERE_MIN_M = 400;

export type GhostFit =
  | { fits: true; summary: RunSummary; profile: TimeProfile; finishSec: number }
  | { fits: false; reason: 'notCompleted' | 'offRoute' | 'lateStart' | 'tooFast' };

/** Speed (m/s) of the placeholder reference for the first pass; the profile doesn't depend on it. */
const PLACEHOLDER_SPEED = 3;

/**
 * Most matching a run may cost (route segments examined, RouteMatcher.work): this allowance, plus this
 * much per fix. Honest runs cost 12–22 segments a fix (about 30 with every fix at the worst accuracy
 * accepted), and a long pause or GPS gap adds up to two searches of the whole route, which the allowance
 * covers many times over. A file someone sent controls both its run and its own route: without a budget,
 * a long gap followed by thousands of fixes that never rejoin the route, or points a centimetre apart,
 * would make every fix search the whole route, and the import would hang for many minutes. With it, a
 * hostile file costs at most about what an honest run with as many fixes does. A run over budget doesn't
 * fit ('offRoute': only a run that keeps the matcher searching off the route, or a forged route, gets
 * there).
 */
const MATCH_WORK_ALLOWANCE = 1_000_000;
const MATCH_WORK_PER_FIX = 50;

/**
 * Measures a run on a route as buildRouteFromRecording does: a pass against a placeholder for the
 * run's profile, then one against that profile, so the summary describes the run relative to itself.
 * The run fits when it completed the route, spent at most 60 s off route, began at most 100 m before
 * the start (its lead-in) and averaged at most 7 m/s; the first check that fails is the reason.
 * `autoPause` is the run's own setting, so its time is the one its runner saw.
 */
export function fitGhostToRoute(
  route: { geometry: RouteGeometry; climbs: Climb[] },
  events: readonly SessionEvent[],
  opts: { autoPause: boolean },
): GhostFit {
  const length = route.geometry.length;
  if (!(length > 0)) return { fits: false, reason: 'notCompleted' };
  const placeholder: TimeProfile = { d: [0, length], t: [0, length / PLACEHOLDER_SPEED] };
  const measured = measure(route, placeholder, events, opts.autoPause);
  if (measured === null) return { fits: false, reason: 'offRoute' };
  const first = measured.route;
  if (!first?.completed || first.finishSec === null) return { fits: false, reason: 'notCompleted' };
  if (first.offRouteSec > GHOST_FIT.maxOffRouteSec) return { fits: false, reason: 'offRoute' };
  if (first.leadInM === undefined || first.leadInM > GHOST_FIT.maxLeadInM) return { fits: false, reason: 'lateStart' };
  if (!(first.finishSec > 0) || length / first.finishSec > GHOST_FIT.maxSpeed) return { fits: false, reason: 'tooFast' };
  const profile = first.profile;
  // the same events on the same route: the matcher does the same work again, so this is never over budget
  const summary = measure(route, profile, events, opts.autoPause);
  if (summary === null) return { fits: false, reason: 'offRoute' };
  const finishSec = summary.route?.finishSec ?? first.finishSec;
  return { fits: true, summary, profile, finishSec };
}

/**
 * The run's summary on the route against `reference`, as computeRunProfile gives it, or null once the
 * matching has cost more than the budget (MATCH_WORK_ALLOWANCE + MATCH_WORK_PER_FIX per fix).
 */
function measure(
  route: { geometry: RouteGeometry; climbs: Climb[] },
  reference: TimeProfile,
  events: readonly SessionEvent[],
  autoPause: boolean,
): RunSummary | null {
  let fixes = 0;
  for (const e of events) if (e.type === 'fix') fixes++;
  const budget = MATCH_WORK_ALLOWANCE + MATCH_WORK_PER_FIX * fixes;
  const session = new RunSession({ mode: 'route', route: { geometry: route.geometry, climbs: route.climbs }, reference, autoPause });
  for (const e of events) {
    session.apply(e);
    if (session.matchWork() > budget) return null;
  }
  return session.summary();
}
