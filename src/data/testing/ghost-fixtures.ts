import {
  RunSession,
  buildRouteFromRecording,
  fitGhostToRoute,
  ghostFileText,
  parseGhostFile,
  simulateRun,
  toEvents,
  type Climb,
  type ParsedGhost,
  type RouteGeometry,
  type SimRoutePoint,
} from '@/core';

import type { GhostAddition } from '../ghosts';

/** For tests: a friend's run on `shape`, as their phone writes it into a ghost file. */
export function ghostText(opts: {
  shape: SimRoutePoint[];
  startMs: number;
  seed: number;
  id?: string;
  sender?: string;
  speed?: number;
  /** The file's route name; null sends no route. Default "Canal Path". */
  routeName?: string | null;
  simulated?: boolean;
  autoPause?: boolean;
  /** Where the runner stood still (simulateRun's stops). */
  stops?: { atSec: number; durationSec: number }[];
}): string {
  const events = toEvents(
    simulateRun(opts.shape, { speed: () => opts.speed ?? 3.5, startMs: opts.startMs, seed: opts.seed, stops: opts.stops }).fixes,
  );
  const autoPause = opts.autoPause ?? false;
  const routeName = opts.routeName === undefined ? 'Canal Path' : opts.routeName;
  // the route is the sender's own recording of this run, so the run always fits it
  const own = routeName === null ? null : buildRouteFromRecording(events, { autoPause });
  const fit = own && fitGhostToRoute(own, events, { autoPause });
  if (fit && !fit.fits) throw new Error(`ghostText: the run doesn't fit its own route (${fit.reason})`);
  // without a route, a file's finish is the run's whole run time
  const recordingSec = RunSession.replay({ mode: 'record', autoPause }, events).summary().runSec;
  return ghostFileText({
    sender: opts.sender ?? 'Sam',
    run: {
      id: opts.id ?? 'sam-run-1',
      startedAt: (events[0] as { t: number }).t,
      finishSec: fit?.fits ? fit.finishSec : recordingSec,
      autoPause,
      simulated: opts.simulated ?? false,
      events,
    },
    route: own && routeName !== null ? { name: routeName, geometry: own.geometry, climbs: own.climbs } : null,
  });
}

/** For tests: parses a ghost file that must be valid. */
export function parsedGhost(text: string, now: number): Extract<ParsedGhost, { ok: true }> {
  const p = parseGhostFile(text, now);
  if (!p.ok) throw new Error(`parsedGhost: ${p.error}`);
  return p;
}

/** For tests: what the import adds for a parsed ghost: a placement on each of `routes` it fits, and "Add as a Route" if asked. */
export function additionFor(
  p: Extract<ParsedGhost, { ok: true }>,
  routes: readonly { id: string; geometry: RouteGeometry; climbs: Climb[] }[],
  opts: { addRoute?: boolean; isSample?: boolean } = {},
): GhostAddition {
  const placements: GhostAddition['placements'] = [];
  for (const r of routes) {
    const fit = fitGhostToRoute(r, p.ghost.run.events, { autoPause: p.ghost.run.autoPause });
    if (fit.fits) placements.push({ routeId: r.id, summary: fit.summary, finishSec: fit.finishSec });
  }
  return {
    ghost: p.ghost,
    home: p.ownFit?.summary ?? p.recording,
    placements,
    addRoute: opts.addRoute && p.ownFit ? { summary: p.ownFit.summary, finishSec: p.ownFit.finishSec } : null,
    isSample: opts.isSample,
  };
}
