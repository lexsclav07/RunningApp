/**
 * The ghost file: one completed run sent to a friend as `.ghostpace` (UTF-8 JSON, no pretty-printing).
 * It holds the run's raw events (so it replays exactly), its own auto-pause and simulated flags, its
 * finish time, the sender's name, and its route (name, geometry, climbs) or null. Nothing else.
 *
 * A received file is hostile until checked. `parseGhostFile` runs the checks in this order, and the first
 * failure decides the message:
 * 1. size > 0 (else damaged) and ≤ 16 MiB in UTF-8 (else tooLarge);
 * 2. JSON, an object, `format === "ghostpace.ghost"` (else notGhost);
 * 3. `version` an integer ≤ 1 (a later one is newer; anything else damaged);
 * 4. shape and types: every number finite, times between 2020-01-01 and now + 1 day, coordinates in
 *    range, 2–100,000 events, a run id of 1–64 of [A-Za-z0-9_-] (else damaged);
 * 5. event order: one start, first; one finish, last, at most 48 h later; pause only while running and
 *    resume only while paused; fix times strictly increasing, marker times never decreasing, every time
 *    from start − 60 s to the finish; `run.startedAt` = the start's time (else damaged);
 * 6. replayed as a recording with the file's auto-pause flag: ≥ 10 s of run time, some distance, and at
 *    most 7 m/s on average (else damaged), which stops a forged auto-pause from erasing its time;
 * 7. the route, if any, is valid geometry (else the route is dropped, not the ghost); its climbs are
 *    recomputed from the checked points;
 * 8. the run fits its own route (fitGhostToRoute; else the route is dropped) and the replayed finish is
 *    within 5 s of `run.finishSec`, or with no route the recording's run time is (else damaged).
 * Every object is rebuilt field by field from the known fields, so nothing extra is ever kept. The file's
 * finish time is only a check: times shown are always measured on this phone.
 */
import { detectClimbs } from './elevation';
import { formatDistance } from './format';
import { haversine } from './geo';
import { fitGhostToRoute, GHOST_FIT, type GhostFit } from './ghost-fit';
import { cleanName, possessive, ROUTE_NAME_MAX, SENDER_MAX } from './names';
import { RunSession } from './session';
import type { Climb, GpsFix, RouteGeometry, RoutePoint, RunSummary, SessionEvent } from './types';

export const GHOST_FORMAT = 'ghostpace.ghost';
export const GHOST_VERSION = 1;
/** Largest file read, in bytes: a 12 h run is about 7.3 MB. */
export const GHOST_MAX_BYTES = 16 * 1024 * 1024;
/** The file type: fixed once shipped, or every file already sent is orphaned. */
export const GHOST_MIME = 'application/vnd.ghostpace.ghost+json';
export const GHOST_UTI = 'com.lexsclav.ghostpace.ghost';
export const GHOST_EXTENSION = 'ghostpace';

export interface GhostRoute { name: string; geometry: RouteGeometry; climbs: Climb[] }
export interface GhostFile {
  version: 1;
  sender: string;
  run: { id: string; startedAt: number; finishSec: number; autoPause: boolean; simulated: boolean; events: SessionEvent[] };
  /** After parsing: checked, climbs recomputed, and null when it didn't fit the run. */
  route: GhostRoute | null;
}
export type GhostFileError = 'notGhost' | 'newer' | 'damaged' | 'tooLarge';
export type ParsedGhost =
  | {
      ok: true;
      ghost: GhostFile;
      /** The run replayed as a recording with its own auto-pause flag. */
      recording: RunSummary;
      /** The run measured on the file's own route (validation step 8); null without one, or when it didn't fit. */
      ownFit: Extract<GhostFit, { fits: true }> | null;
    }
  | { ok: false; error: GhostFileError };

/** Shown when a file's sender name cleans to nothing, and when a route name does. */
export const UNNAMED_SENDER = 'Friend';
export const UNNAMED_ROUTE = 'Untitled route';

const MIN_EVENTS = 2;
const MAX_EVENTS = 100_000;
const MIN_POINTS = 2;
const MAX_POINTS = 50_000;
const MAX_CLIMBS = 500;
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const EARLIEST_MS = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;
/** Fixes may come up to this long before the start (ms). */
const BEFORE_START_MS = 60_000;
const MAX_RUN_MS = 48 * 3600_000;
const MIN_RUN_SEC = 10;
/** The replayed finish must be within this of the file's (s). */
const FINISH_TOLERANCE_SEC = 5;
const MIN_ROUTE_M = 100;
const MAX_ROUTE_M = 500_000;
/** The route's length must equal its last point's d within this (m). */
const LENGTH_TOLERANCE_M = 0.5;
/** A step's great-circle length may exceed its Δd by at most this (m) plus STEP_TOLERANCE_SHARE of Δd. */
const STEP_TOLERANCE_M = 1;
const STEP_TOLERANCE_SHARE = 0.01;
/**
 * The steps' great-circle lengths must add up to at least this share of the length. A step may be shorter
 * across than along (a turnaround inside one 5 m step loses up to ≈ 4 m), so this is checked over the
 * whole route: honest routes keep ≥ 99 %, even on noisy hairpins.
 */
const MIN_CHORD_SHARE = 0.95;
const ELE_MIN = -500;
const ELE_MAX = 9000;
const ALT_MIN = -1000;
const ALT_MAX = 10_000;
const FILE_NAME_MAX = 120;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isBool = (x: unknown): x is boolean => typeof x === 'boolean';
/** An own field only, so nothing is ever read from a prototype. */
const field = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
/** A finite number, or null (also for an absent field); undefined when it's neither. */
function nullableNum(x: unknown): number | null | undefined {
  if (x === null || x === undefined) return null;
  return isNum(x) ? x : undefined;
}
const inRange = (x: unknown, lo: number, hi: number): x is number => isNum(x) && x >= lo && x <= hi;

/** Thrown inside the parser to stop at the first failed check. */
class Refused extends Error {
  constructor(readonly kind: GhostFileError) {
    super(kind);
  }
}
const refuse = (kind: GhostFileError): never => {
  throw new Refused(kind);
};

export function parseGhostFile(text: string, now: number = Date.now()): ParsedGhost {
  try {
    return { ok: true, ...parse(text, now) };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.kind };
    // anything unexpected in a hostile file is damage, never a crash
    return { ok: false, error: 'damaged' };
  }
}

function parse(text: string, now: number): Omit<Extract<ParsedGhost, { ok: true }>, 'ok'> {
  // 1. size
  if (typeof text !== 'string' || text.length === 0) refuse('damaged');
  if (utf8Exceeds(text, GHOST_MAX_BYTES)) refuse('tooLarge');
  // 2. a ghost at all
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return refuse('notGhost');
  }
  if (!isObj(json) || field(json, 'format') !== GHOST_FORMAT) refuse('notGhost');
  const file = json as Obj;
  // 3. version
  const version = field(file, 'version');
  if (typeof version === 'number' && Number.isInteger(version) && version > GHOST_VERSION) refuse('newer');
  if (version !== GHOST_VERSION) refuse('damaged');
  // 4. shape and types
  const latest = now + DAY_MS;
  const isTime = (t: unknown): t is number => inRange(t, EARLIEST_MS, latest);
  const sender = field(file, 'sender');
  const run = field(file, 'run');
  if (typeof sender !== 'string' || !isObj(run)) return refuse('damaged');
  const id = field(run, 'id');
  const startedAt = field(run, 'startedAt');
  const finishSec = field(run, 'finishSec');
  const autoPause = field(run, 'autoPause');
  const simulated = field(run, 'simulated');
  const rawEvents = field(run, 'events');
  if (typeof id !== 'string' || !RUN_ID.test(id) || !isTime(startedAt) || !isNum(finishSec) || finishSec < 0) refuse('damaged');
  if (!isBool(autoPause) || !isBool(simulated)) refuse('damaged');
  if (!Array.isArray(rawEvents) || rawEvents.length < MIN_EVENTS || rawEvents.length > MAX_EVENTS) return refuse('damaged');
  const events = rawEvents.map((e) => readEvent(e, isTime) ?? refuse('damaged'));
  const rawRoute = field(file, 'route');
  if (rawRoute !== null && rawRoute !== undefined && !isObj(rawRoute)) refuse('damaged');
  // 5. event order
  checkOrder(events, startedAt as number);
  // 6. plausible as a run
  const recording = RunSession.replay({ mode: 'record', autoPause: autoPause as boolean }, events).summary();
  if (!(recording.runSec >= MIN_RUN_SEC) || !(recording.distance > 0) || recording.distance / recording.runSec > GHOST_FIT.maxSpeed) {
    refuse('damaged');
  }
  // 7. the route's geometry
  let route = rawRoute ? readRoute(rawRoute as Obj) : null;
  // 8. the run on its own route, and its finish time
  let ownFit: Extract<GhostFit, { fits: true }> | null = null;
  if (route) {
    const fit = fitGhostToRoute(route, events, { autoPause: autoPause as boolean });
    if (fit.fits) {
      if (Math.abs(fit.finishSec - (finishSec as number)) > FINISH_TOLERANCE_SEC) refuse('damaged');
      ownFit = fit;
    } else {
      route = null; // usable Anywhere; the file's finish was measured on that route, so there's nothing to check
    }
  } else if (!rawRoute && Math.abs(recording.runSec - (finishSec as number)) > FINISH_TOLERANCE_SEC) {
    refuse('damaged');
  }
  const ghost: GhostFile = {
    version: GHOST_VERSION,
    sender: cleanName(sender as string, SENDER_MAX) || UNNAMED_SENDER,
    run: {
      id: id as string,
      startedAt: startedAt as number,
      finishSec: finishSec as number,
      autoPause: autoPause as boolean,
      simulated: simulated as boolean,
      events,
    },
    route,
  };
  return { ghost, recording, ownFit };
}

/** Whether `text` takes more than `max` bytes in UTF-8, counted without encoding it. */
function utf8Exceeds(text: string, max: number): boolean {
  if (text.length > max) return true;
  if (text.length * 3 <= max) return false;
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const n = text.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) i++;
      bytes += 4; // a surrogate pair is 4 bytes; a lone surrogate becomes U+FFFD (3), close enough
    } else bytes += 3;
    if (bytes > max) return true;
  }
  return false;
}

const MARKERS = new Set(['start', 'pause', 'resume', 'finish']);

/** One event rebuilt from its known fields, or null when it isn't one. */
function readEvent(e: unknown, isTime: (t: unknown) => t is number): SessionEvent | null {
  if (!isObj(e)) return null;
  const type = field(e, 'type');
  if (type === 'fix') {
    const f = field(e, 'fix');
    if (!isObj(f)) return null;
    const fix = readFix(f, isTime);
    return fix && { type: 'fix', fix };
  }
  if (typeof type !== 'string' || !MARKERS.has(type)) return null;
  const t = field(e, 't');
  return isTime(t) ? ({ type, t } as SessionEvent) : null;
}

function readFix(f: Obj, isTime: (t: unknown) => t is number): GpsFix | null {
  const t = field(f, 't');
  const lat = field(f, 'lat');
  const lon = field(f, 'lon');
  // iOS reports an invalid coordinate or altitude with a negative accuracy; the engine reads it so
  const hAcc = nullableNum(field(f, 'hAcc'));
  const vAcc = nullableNum(field(f, 'vAcc'));
  const alt = nullableNum(field(f, 'alt'));
  const speed = nullableNum(field(f, 'speed'));
  const course = nullableNum(field(f, 'course'));
  if (!isTime(t) || !inRange(lat, -90, 90) || !inRange(lon, -180, 180)) return null;
  if (hAcc === undefined || vAcc === undefined || alt === undefined || speed === undefined || course === undefined) return null;
  if (alt !== null && (alt < ALT_MIN || alt > ALT_MAX)) return null;
  return { t, lat, lon, hAcc, alt, vAcc, speed, course };
}

const eventTime = (e: SessionEvent) => (e.type === 'fix' ? e.fix.t : e.t);

function checkOrder(events: readonly SessionEvent[], startedAt: number): void {
  const first = events[0];
  const last = events[events.length - 1];
  if (first.type !== 'start' || last.type !== 'finish') refuse('damaged');
  const start = eventTime(first);
  const finish = eventTime(last);
  if (start !== startedAt || finish - start > MAX_RUN_MS) refuse('damaged');
  let paused = false;
  let lastFix = -Infinity;
  let lastMarker = -Infinity;
  events.forEach((e, i) => {
    const t = eventTime(e);
    if (t < start - BEFORE_START_MS || t > finish) refuse('damaged');
    if (e.type === 'fix') {
      if (t <= lastFix) refuse('damaged');
      lastFix = t;
      return;
    }
    if (t < lastMarker) refuse('damaged');
    lastMarker = t;
    if (e.type === 'start' && i !== 0) refuse('damaged');
    if (e.type === 'finish' && i !== events.length - 1) refuse('damaged');
    if (e.type === 'pause') {
      if (paused) refuse('damaged');
      paused = true;
    } else if (e.type === 'resume') {
      if (!paused) refuse('damaged');
      paused = false;
    }
  });
}

/** The route rebuilt from its known fields with its climbs recomputed, or null when it isn't valid geometry. */
function readRoute(r: Obj): GhostRoute | null {
  const name = field(r, 'name');
  const g = field(r, 'geometry');
  const rawClimbs = field(r, 'climbs');
  if (typeof name !== 'string' || !isObj(g)) return null;
  const rawPoints = field(g, 'points');
  const length = field(g, 'length');
  const isLoop = field(g, 'isLoop');
  const elevationReliable = field(g, 'elevationReliable');
  if (!Array.isArray(rawPoints) || rawPoints.length < MIN_POINTS || rawPoints.length > MAX_POINTS) return null;
  if (!inRange(length, MIN_ROUTE_M, MAX_ROUTE_M) || !isBool(isLoop) || !isBool(elevationReliable)) return null;
  // the file's climbs are only shape-checked: they're recomputed below
  if (!Array.isArray(rawClimbs) || rawClimbs.length > MAX_CLIMBS || !rawClimbs.every(validClimb)) return null;
  const points: RoutePoint[] = [];
  let chords = 0;
  for (const p of rawPoints) {
    if (!isObj(p)) return null;
    const lat = field(p, 'lat');
    const lon = field(p, 'lon');
    const d = field(p, 'd');
    const ele = nullableNum(field(p, 'ele'));
    if (!inRange(lat, -90, 90) || !inRange(lon, -180, 180) || !isNum(d) || ele === undefined) return null;
    if (ele !== null && (ele < ELE_MIN || ele > ELE_MAX)) return null;
    const point: RoutePoint = { lat, lon, d, ele };
    const prev = points[points.length - 1];
    if (prev) {
      const step = d - prev.d;
      if (!(step > 0)) return null;
      // a step can't be longer across than along the route
      const chord = haversine(prev, point);
      if (chord > step + STEP_TOLERANCE_M + STEP_TOLERANCE_SHARE * step) return null;
      chords += chord;
    } else if (d !== 0) return null;
    points.push(point);
  }
  if (Math.abs((length as number) - points[points.length - 1].d) > LENGTH_TOLERANCE_M) return null;
  // nor can the route be much longer along than its points are across
  if (chords < MIN_CHORD_SHARE * (length as number)) return null;
  const geometry: RouteGeometry = { points, length: length as number, isLoop: isLoop as boolean, elevationReliable: elevationReliable as boolean };
  return { name: cleanName(name, ROUTE_NAME_MAX) || UNNAMED_ROUTE, geometry, climbs: detectClimbs(points) };
}

function validClimb(c: unknown): boolean {
  if (!isObj(c)) return false;
  return ['startD', 'endD', 'gain', 'avgGrade', 'maxGrade'].every((k) => isNum(field(c, k)));
}

/** The file's text, built field by field: nothing but the listed fields can reach it. */
export function ghostFileText(g: Omit<GhostFile, 'version'>): string {
  const { run, route } = g;
  return JSON.stringify({
    format: GHOST_FORMAT,
    version: GHOST_VERSION,
    sender: g.sender,
    run: {
      id: run.id,
      startedAt: run.startedAt,
      finishSec: run.finishSec,
      autoPause: run.autoPause,
      simulated: run.simulated,
      events: run.events.map(writeEvent),
    },
    route: route && {
      name: route.name,
      geometry: {
        points: route.geometry.points.map((p) => ({ lat: p.lat, lon: p.lon, d: p.d, ele: p.ele })),
        length: route.geometry.length,
        isLoop: route.geometry.isLoop,
        elevationReliable: route.geometry.elevationReliable,
      },
      climbs: route.climbs.map((c) => ({ startD: c.startD, endD: c.endD, gain: c.gain, avgGrade: c.avgGrade, maxGrade: c.maxGrade })),
    },
  });
}

function writeEvent(e: SessionEvent): SessionEvent {
  if (e.type !== 'fix') return { type: e.type, t: e.t };
  const f = e.fix;
  return { type: 'fix', fix: { t: f.t, lat: f.lat, lon: f.lon, hAcc: f.hAcc, alt: f.alt, vAcc: f.vAcc, speed: f.speed, course: f.course } };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Characters a file name can't hold on the systems a ghost passes through, and control characters. */
const UNSAFE_IN_FILE_NAME = /[\u0000-\u001F\u007F-\u009F/\\:*?"<>|]/g;

/**
 * "Sam’s ghost – Riverside Loop.ghostpace", or with no route "Sam’s ghost – 5.02 km, 15 Dec.ghostpace"
 * (the run's local date). Unsafe characters become spaces, spaces are collapsed, and the name is at most
 * 120 characters with its extension.
 */
export function ghostFileName(sender: string, routeName: string | null, distanceM: number, startedAt: number): string {
  const safe = (s: string, max: number) => cleanName(s.replace(UNSAFE_IN_FILE_NAME, ' '), max);
  const who = possessive(safe(sender, SENDER_MAX) || UNNAMED_SENDER);
  const route = routeName === null ? '' : safe(routeName, ROUTE_NAME_MAX);
  const date = new Date(startedAt);
  const what = route || `${formatDistance(distanceM)}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  const extension = `.${GHOST_EXTENSION}`;
  const stem = safe(`${who} ghost – ${what}`, FILE_NAME_MAX - extension.length);
  return `${stem}${extension}`;
}
