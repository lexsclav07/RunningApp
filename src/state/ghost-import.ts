import {
  ANYWHERE_MIN_M,
  RunSession,
  activeFixes,
  anywhereReference,
  fitGhostToRoute,
  formatFinish,
  haversine,
  parseGhostFile,
  possessive,
  type GhostFile,
  type GhostFileError,
  type ParsedGhost,
  type RunSummary,
} from '@/core';
import {
  addGhost,
  getGhost,
  getRoute,
  getRun,
  isFriendRun,
  isGhostRun,
  listRoutes,
  type GhostAddition,
  type GhostItem,
  type RouteRecord,
  type SqlDb,
} from '@/data';
import type { ReadGhostError } from '@/services/ghost-file';

/**
 * Importing a friend's ghost (spec §4). planImport works out everything the import screen offers without
 * writing anything; commitImport stores it when the runner taps Add or a race button.
 */

export type ImportError = GhostFileError | ReadGhostError | 'tooShort';
/** The ghost measured on one of your routes it fits. */
export interface ImportFit { routeId: string; routeName: string; summary: RunSummary; finishSec: number }
export type ImportPlan =
  | { kind: 'error'; error: ImportError; distance?: number }
  | { kind: 'own'; runId: string }
  | {
      kind: 'ready';
      parsed: Extract<ParsedGhost, { ok: true }>;
      /** Your routes it fits, nearest start first: one "Race on …" button each. */
      fits: ImportFit[];
      /** "Add “Canal Path” as a Route": no route of yours fits and the file's route passed its checks. */
      canAddRoute: boolean;
      /** "Race Anywhere · 5.14 km": the distance the race ends at and the ghost's time there; null when too short. */
      anywhere: { distance: number; finishSec: number } | null;
      /** The ghost as already added here, or null. */
      existing: GhostItem | null;
      /** "Measured on your route. Sam’s own time was 24:04." when they differ by ≥ 2 s, else null. */
      timeNote: string | null;
    };
export type ImportChoice = { kind: 'add' } | { kind: 'route'; routeId: string } | { kind: 'anywhere' } | { kind: 'addRoute' };

/** Routes are checked only when they start this close to the run's first active fix (m)… */
const MATCH_START_M = 150;
/** …are at most this many times the run's distance… */
const MATCH_LENGTH_SHARE = 1.25;
/** …and among the nearest this many. */
const MATCH_MAX_ROUTES = 20;
/** The time measured on your route is explained when it differs from the sender's by this much (s). */
const TIME_NOTE_SEC = 2;

/**
 * Your routes the ghost fits (fitGhostToRoute), nearest start first. Checked: your non-sample routes that
 * start within 150 m of the run's first active fix and are at most 1.25 × its distance, at most the 20
 * with the nearest start. `onProgress` is awaited before each route is measured, so a spinner can turn.
 * `distance` is the run's whole distance as its runner saw it (the parser's recording has it already).
 * Routes in `exclude` (the ghost page: those it is already on) are left out.
 */
export async function matchGhostToRoutes(
  db: SqlDb,
  ghost: GhostFile,
  onProgress?: () => Promise<void>,
  distance: number = RunSession.replay({ mode: 'record', autoPause: ghost.run.autoPause }, ghost.run.events).summary().distance,
  exclude: ReadonlySet<string> = new Set(),
): Promise<ImportFit[]> {
  const events = ghost.run.events;
  const first = activeFixes(events)[0];
  if (!first) return [];
  const candidates: { route: RouteRecord; start: number }[] = [];
  for (const item of await listRoutes(db)) {
    if (item.isSample || exclude.has(item.id) || !(item.length <= MATCH_LENGTH_SHARE * distance)) continue;
    const route = await getRoute(db, item.id);
    const p = route?.geometry.points[0];
    if (!route || !p) continue;
    const start = haversine(first, p);
    if (start <= MATCH_START_M) candidates.push({ route, start });
  }
  candidates.sort((a, b) => a.start - b.start || a.route.id.localeCompare(b.route.id));
  const fits: ImportFit[] = [];
  for (const { route } of candidates.slice(0, MATCH_MAX_ROUTES)) {
    await onProgress?.();
    const fit = fitGhostToRoute(route, events, { autoPause: ghost.run.autoPause });
    if (fit.fits) fits.push({ routeId: route.id, routeName: route.name, summary: fit.summary, finishSec: fit.finishSec });
  }
  return fits;
}

/**
 * What a ghost file offers here, without writing anything: an error, "your own run", or the routes it
 * fits, their route to add, the Anywhere race and whether it is already here. A file with the id of a
 * ghost already here but another run is damaged. `onProgress` is awaited
 * between routes (matchGhostToRoutes). `onParsed` gets the checked file before your routes are checked,
 * so the screen can show whose ghost it is while it waits; never for your own run. `now` is what the
 * file's times are checked against (parseGhostFile).
 */
export async function planImport(
  db: SqlDb,
  text: string,
  onProgress?: () => Promise<void>,
  onParsed?: (parsed: Extract<ParsedGhost, { ok: true }>) => void,
  now = Date.now(),
): Promise<ImportPlan> {
  const parsed = parseGhostFile(text, now);
  if (!parsed.ok) return { kind: 'error', error: parsed.error };
  const { ghost } = parsed;
  // Ghost Pace is in the sender's own share sheet, as it owns the type
  const mine = await getRun(db, ghost.run.id);
  if (mine && !isFriendRun(mine)) return { kind: 'own', runId: mine.id };
  const existing = await getGhost(db, ghost.run.id);
  // the same ghost id with another run: an altered copy, which must not race under the first sender's name
  if (existing && !(await isGhostRun(db, existing.homeRunId, ghost.run.events))) return { kind: 'error', error: 'damaged' };
  onParsed?.(parsed);
  const fits = await matchGhostToRoutes(db, ghost, onProgress, parsed.recording.distance);
  const canAddRoute = fits.length === 0 && ghost.route !== null && parsed.ownFit !== null;
  const reference = anywhereReference({ summary: parsed.ownFit?.summary ?? parsed.recording, events: ghost.run.events, autoPause: ghost.run.autoPause });
  const reach = reference ? reference.d[reference.d.length - 1] : 0;
  const anywhere = reference && reach >= ANYWHERE_MIN_M ? { distance: reach, finishSec: reference.t[reference.t.length - 1] } : null;
  if (fits.length === 0 && !canAddRoute && !anywhere && !existing) {
    return { kind: 'error', error: 'tooShort', distance: parsed.recording.distance };
  }
  const name = existing?.friendName ?? ghost.sender;
  const measured = fits[0]?.finishSec;
  const timeNote =
    measured !== undefined && Math.abs(measured - ghost.run.finishSec) >= TIME_NOTE_SEC
      ? `Measured on your route. ${possessive(name)} own time was ${formatFinish(ghost.run.finishSec)}.`
      : null;
  return { kind: 'ready', parsed, fits, canAddRoute, anywhere, existing, timeNote };
}

/**
 * Stores the ghost for the button tapped (one transaction, addGhost): its home row and a placement on
 * every route it fits, whichever button; "Add as a Route" also makes the route from the file's own route.
 * Returns the route to race on (null for Add and Anywhere). A ghost already here gets only what's missing.
 * `isSample` marks every row as sample data (Load Sample Data); `now` is when it was added.
 */
export async function commitImport(
  db: SqlDb,
  plan: Extract<ImportPlan, { kind: 'ready' }>,
  choice: ImportChoice,
  opts: { isSample?: boolean; now?: number } = {},
): Promise<{ ghostId: string; routeId: string | null }> {
  const { parsed } = plan;
  if (choice.kind === 'route' && !plan.fits.some((f) => f.routeId === choice.routeId)) throw new Error('This ghost doesn’t fit that route.');
  if (choice.kind === 'anywhere' && !plan.anywhere) throw new Error('This ghost is too short to race anywhere.');
  if (choice.kind === 'addRoute' && !(plan.canAddRoute && parsed.ownFit)) throw new Error('This ghost has no route to add.');
  const addition: GhostAddition = {
    ghost: parsed.ghost,
    home: parsed.ownFit?.summary ?? parsed.recording,
    placements: plan.fits.map((f) => ({ routeId: f.routeId, summary: f.summary, finishSec: f.finishSec })),
    addRoute: choice.kind === 'addRoute' && parsed.ownFit ? { summary: parsed.ownFit.summary, finishSec: parsed.ownFit.finishSec } : null,
    isSample: opts.isSample,
  };
  const { ghostId, newRouteId } = await addGhost(db, addition, opts.now);
  const routeId = choice.kind === 'route' ? choice.routeId : choice.kind === 'addRoute' ? newRouteId : null;
  return { ghostId, routeId };
}
