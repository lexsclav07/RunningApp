import { buildRouteFromRecording, fitGhostToRoute, ghostFileText, makeRoute, simulateRun, toEvents } from '@/core';

import { SAMPLE_FRIEND, hillRunner } from './sample-data';

/**
 * The sample ghost file that reviewers download (docs/samples/sample-ghost.ghostpace): Sample Runner's
 * simulated 3 km out-and-back along a harbour, with his own recording of it as the route. It doesn't fit
 * the sample route, so opening it shows "Add as a Route" and "Race Anywhere". Fixed seeds and times make
 * the same text every time; src/dev/__tests__/sample-ghost.test.ts checks the committed file against it.
 */
export const SAMPLE_GHOST_ROUTE = 'Sample · Harbour Out and Back';
const LENGTH = 3000;
/** Sun 15 Nov 2026, 6:30 am in Sydney. */
const STARTED_AT = Date.UTC(2026, 10, 14, 19, 30);
const HARBOUR = { lat: -33.8569, lon: 151.2153 };

export function sampleGhostText(): string {
  const shape = makeRoute('outAndBack', { length: LENGTH, origin: HARBOUR });
  const events = toEvents(simulateRun(shape, { speed: hillRunner(3.05), startMs: STARTED_AT, seed: 301 }).fixes);
  const own = buildRouteFromRecording(events);
  const fit = fitGhostToRoute(own, events, { autoPause: false });
  if (!fit.fits) throw new Error(`The sample ghost doesn’t fit its own route (${fit.reason}).`);
  return ghostFileText({
    sender: SAMPLE_FRIEND,
    run: { id: 'sample-harbour-out-and-back', startedAt: (events[0] as { t: number }).t, finishSec: fit.finishSec, autoPause: false, simulated: true, events },
    route: { name: SAMPLE_GHOST_ROUTE, geometry: own.geometry, climbs: own.climbs },
  });
}
