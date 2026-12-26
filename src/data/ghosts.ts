/**
 * Friends' ghosts. A ghost (one run a friend sent, identified by the sender's own run id) is stored as runs
 * rows with source 'friend':
 * - one **home row** with no route: the run measured on the file's own route when it fitted, else as a
 *   recording. It is what the ghost page and the Anywhere race read, and it outlives your routes;
 * - one **placement row** per route of yours it fits: the run measured on that route, raced point by point
 *   there (getRunProfile works on it as on any run).
 * Every row has mode 'record' (so no friend row has a race result of its own), the sender's gps or
 * simulated in its config's source, its own auto-pause flag, friend_id, and ghost_id = the sender's run id.
 * listRuns leaves them all out unless asked, so they never count as your runs.
 */
import {
  ANYWHERE_MIN_M,
  UNNAMED_SENDER,
  anywhereReference,
  possessive,
  type GhostFile,
  type RunSummary,
  type SessionEvent,
  type TimeProfile,
} from '@/core';

import { friendForSender, listFriends } from './friends';
import { newId } from './ids';
import { insertRouteRecord, routeGain } from './routes';
import { getRun, getRunEvents, insertRunRecord, listRuns } from './runs';
import type { SqlDb } from './sql';
import type { PersistedRunConfig, RunRecord } from './types';

/** What an import adds, all worked out before anything is written (see addGhost). */
export interface GhostAddition {
  ghost: GhostFile;
  /** The home row's summary: the fit on the file's own route when there was one, else the run as a recording. */
  home: RunSummary;
  /** A placement on each of your routes it fits (fitGhostToRoute). */
  placements: { routeId: string; summary: RunSummary; finishSec: number }[];
  /** "Add “…” as a Route": the run measured on the file's own route (ghost.route). */
  addRoute: { summary: RunSummary; finishSec: number } | null;
  isSample?: boolean;
}

/** A ghost as the screens show it, from its home row. */
export interface GhostItem {
  /** The sender's run id. */
  ghostId: string;
  homeRunId: string;
  friendId: string;
  /** The friend's current name. */
  friendName: string;
  startedAt: number;
  addedAt: number;
  /** The whole run's distance (m). */
  distance: number;
  /** The friend's time (s): on the file's own route when it fitted there, else the whole run's. */
  timeSec: number;
  simulated: boolean;
  isSample: boolean;
  /** The file's route name; null when it had none. */
  routeName: string | null;
  /** The Anywhere race: the distance it ends at and the ghost's time there. Null when shorter than ANYWHERE_MIN_M. */
  anywhere: { distance: number; finishSec: number } | null;
  /** Its placements on your routes. */
  placements: { routeId: string; runId: string; finishSec: number }[];
}

/** Why a ghost can't be deleted now; `message` is for the runner, under `title`. */
export class GhostInUseError extends Error {
  readonly title = 'Can’t Delete This Ghost';
  constructor(message: string) {
    super(message);
    this.name = 'GhostInUseError';
    Object.setPrototypeOf(this, GhostInUseError.prototype);
  }
}

const FINISH_FIRST = 'Finish your run first.';
/** A file with the id of a ghost already here but another run: altered, so it is treated as damaged. */
export const GHOST_MISMATCH = 'This ghost is damaged and can’t be opened.';

/**
 * Whether `events` are exactly those stored for the friend row `runId`. A ghost id (the sender's run id)
 * names one run, so a file that reuses the id of a ghost already here for another run (someone else who
 * has the file, sending their own run under it) must not add to that ghost, or it would race under the
 * first sender's name.
 */
export async function isGhostRun(db: SqlDb, runId: string, events: readonly SessionEvent[]): Promise<boolean> {
  const stored = await getRunEvents(db, runId);
  if (stored.length !== events.length) return false;
  return stored.every((a, i) => {
    const b = events[i];
    if (a.type === 'fix' || b.type === 'fix') {
      if (a.type !== 'fix' || b.type !== 'fix') return false;
      const f = a.fix;
      const g = b.fix;
      return f.t === g.t && f.lat === g.lat && f.lon === g.lon && f.hAcc === g.hAcc && f.alt === g.alt && f.vAcc === g.vAcc && f.speed === g.speed && f.course === g.course;
    }
    return a.type === b.type && a.t === b.t;
  });
}

/** A friend row of `ghost`, on `routeId` (null = the home row). */
function ghostRow(
  ghost: GhostFile,
  ids: { id: string; routeId: string | null; friendId: string },
  summary: RunSummary,
  finishSec: number | null,
  opts: { addedAt: number; isSample: boolean },
): RunRecord {
  const config: PersistedRunConfig = {
    mode: 'record',
    routeId: ids.routeId,
    referenceRunId: null,
    targetFinishSec: null,
    primary: 'baseline',
    checkpointInterval: null,
    source: ghost.run.simulated ? 'simulated' : 'gps',
    autoPause: ghost.run.autoPause,
    ghost: { routeName: ghost.route?.name ?? null, addedAt: opts.addedAt },
  };
  return {
    id: ids.id,
    routeId: ids.routeId,
    mode: 'record',
    status: 'completed',
    source: 'friend',
    startedAt: ghost.run.startedAt,
    endedAt: summary.endedAt,
    config,
    summary,
    finishSec,
    distance: summary.distance,
    isSample: opts.isSample,
    effort: null,
    note: null,
    friendId: ids.friendId,
    ghostId: ghost.run.id,
  };
}

/** The ghost's rows here: which routes it is on, and whose it is. */
async function rowsOf(db: SqlDb, ghostId: string): Promise<{ id: string; route_id: string | null; friend_id: string | null }[]> {
  return db.getAllAsync("SELECT id, route_id, friend_id FROM runs WHERE source = 'friend' AND ghost_id = ? ORDER BY started_at, id", [
    ghostId,
  ]);
}

/**
 * Adds a ghost in one transaction (all or nothing); everything is computed before it opens. It finds or
 * makes the friend, then inserts the home row, a placement for each fitting route, and for "Add as a
 * Route" a placement on a new route made from the file's checked route (its baseline and reference).
 * Adding a ghost already here adds only what's missing: a placement on a route it isn't on yet. A route
 * already made from it is used again. Transactions run one at a time, so a second import can't race this.
 * A different run under the id of a ghost already here adds nothing (isGhostRun): GHOST_MISMATCH.
 */
export async function addGhost(db: SqlDb, a: GhostAddition, now = Date.now()): Promise<{ ghostId: string; newRouteId: string | null }> {
  const { ghost } = a;
  const ghostId = ghost.run.id;
  const events = ghost.run.events;
  const opts = { addedAt: now, isSample: a.isSample ?? false };
  const wantRoute = a.addRoute && ghost.route ? { ...a.addRoute, route: ghost.route } : null;
  let newRouteId: string | null = null;
  await db.withTransactionAsync(async () => {
    const rows = await rowsOf(db, ghostId);
    if (rows.length > 0 && !(await isGhostRun(db, rows[0].id, events))) throw new Error(GHOST_MISMATCH);
    const known = rows.find((r) => r.friend_id !== null)?.friend_id;
    const friendId = known ?? (await friendForSender(db, ghost.sender, now)).id;
    if (!rows.some((r) => r.route_id === null)) {
      await insertRunRecord(db, ghostRow(ghost, { id: newId(), routeId: null, friendId }, a.home, null, opts), events);
    }
    const placed = new Set(rows.map((r) => r.route_id));
    for (const p of a.placements) {
      if (placed.has(p.routeId)) continue;
      // a route deleted while the import screen was open is skipped, never given an orphan placement
      if (!(await db.getFirstAsync('SELECT 1 AS ok FROM routes WHERE id = ?', [p.routeId]))) continue;
      await insertRunRecord(db, ghostRow(ghost, { id: newId(), routeId: p.routeId, friendId }, p.summary, p.finishSec, opts), events);
      placed.add(p.routeId);
    }
    if (wantRoute) {
      const made = await db.getFirstAsync<{ id: string }>(
        `SELECT r.id FROM routes r JOIN runs b ON b.id = r.baseline_run_id
          WHERE b.source = 'friend' AND b.ghost_id = ? ORDER BY r.created_at, r.id LIMIT 1`,
        [ghostId],
      );
      if (made) {
        newRouteId = made.id;
        return;
      }
      const routeId = newId();
      const placementId = newId();
      await insertRunRecord(
        db,
        ghostRow(ghost, { id: placementId, routeId, friendId }, wantRoute.summary, wantRoute.finishSec, opts),
        events,
      );
      const { name, geometry, climbs } = wantRoute.route;
      await insertRouteRecord(db, {
        id: routeId,
        name,
        createdAt: now,
        geometry,
        climbs,
        elevationGain: routeGain(geometry),
        baselineRunId: placementId,
        referenceRunId: placementId,
        target: null,
        comparisonMode: 'both',
        isSample: opts.isSample,
      });
      newRouteId = routeId;
    }
  });
  return { ghostId, newRouteId };
}

/**
 * Places a ghost already here on one of your routes (one recorded since the import), measured there with
 * fitGhostToRoute. Returns the placement's run id; a ghost already on that route keeps its placement.
 */
export async function placeGhost(db: SqlDb, ghostId: string, routeId: string, summary: RunSummary, finishSec: number): Promise<string> {
  let runId = '';
  await db.withTransactionAsync(async () => {
    const rows = await rowsOf(db, ghostId);
    const there = rows.find((r) => r.route_id === routeId);
    if (there) {
      runId = there.id;
      return;
    }
    const homeRow = rows.find((r) => r.route_id === null);
    const home = homeRow ? await getRun(db, homeRow.id) : null;
    if (!home) throw new Error('That ghost is no longer here.');
    if (!(await db.getFirstAsync('SELECT 1 AS ok FROM routes WHERE id = ?', [routeId]))) throw new Error('That route no longer exists.');
    runId = newId();
    const placement: RunRecord = {
      ...home,
      id: runId,
      routeId,
      endedAt: summary.endedAt,
      config: { ...home.config, routeId },
      summary,
      finishSec,
      distance: summary.distance,
    };
    await insertRunRecord(db, placement, await getRunEvents(db, home.id));
  });
  return runId;
}

/** The ghost's Anywhere race in brief, by home row id: its events never change, so it is worked out once. */
const anywhereBrief = new Map<string, GhostItem['anywhere']>();

async function anywhereOf(db: SqlDb, home: RunRecord): Promise<GhostItem['anywhere']> {
  let brief = anywhereBrief.get(home.id);
  if (brief === undefined) {
    // the fit on Sam's own route is in the home row; only a ghost without one needs its events replayed
    const fitted = home.summary?.route?.completed ? home.summary.route.profile : null;
    const profile = fitted ?? (await homeReference(db, home));
    const distance = profile?.d[profile.d.length - 1] ?? 0;
    brief = profile && distance >= ANYWHERE_MIN_M ? { distance, finishSec: profile.t[profile.t.length - 1] } : null;
    anywhereBrief.set(home.id, brief);
  }
  return brief;
}

function homeReference(db: SqlDb, home: RunRecord): Promise<TimeProfile | null> {
  return getRunEvents(db, home.id).then((events) =>
    anywhereReference({ summary: home.summary, events, autoPause: home.config.autoPause ?? false }),
  );
}

/**
 * Ghosts here, newest run first: every ghost, a friend's (`friendId`), or those placed on a route
 * (`routeId`). Each comes from its home row (one per ghost), with its friend's current name.
 */
export async function listGhosts(db: SqlDb, filter: { friendId?: string; routeId?: string } = {}): Promise<GhostItem[]> {
  const homes = await listRuns(db, { routeId: null, status: 'completed', friends: 'only' });
  const placements = await db.getAllAsync<{ id: string; route_id: string; ghost_id: string; finish_sec: number }>(
    `SELECT id, route_id, ghost_id, finish_sec FROM runs
      WHERE source = 'friend' AND status = 'completed' AND route_id IS NOT NULL ORDER BY started_at, id`,
  );
  const names = new Map((await listFriends(db)).map((f) => [f.id, f.name]));
  const seen = new Set<string>();
  const out: GhostItem[] = [];
  for (const home of homes) {
    const ghostId = home.ghostId;
    if (ghostId === null || seen.has(ghostId)) continue;
    seen.add(ghostId);
    if (filter.friendId !== undefined && home.friendId !== filter.friendId) continue;
    const mine = placements.filter((p) => p.ghost_id === ghostId).map((p) => ({ routeId: p.route_id, runId: p.id, finishSec: p.finish_sec }));
    if (filter.routeId !== undefined && !mine.some((p) => p.routeId === filter.routeId)) continue;
    out.push({
      ghostId,
      homeRunId: home.id,
      friendId: home.friendId ?? '',
      friendName: (home.friendId !== null ? names.get(home.friendId) : undefined) ?? UNNAMED_SENDER,
      startedAt: home.startedAt,
      addedAt: home.config.ghost?.addedAt ?? home.startedAt,
      distance: home.summary?.distance ?? home.distance ?? 0,
      timeSec: ghostTime(home),
      simulated: home.config.source === 'simulated',
      isSample: home.isSample,
      routeName: home.config.ghost?.routeName ?? null,
      anywhere: await anywhereOf(db, home),
      placements: mine,
    });
  }
  return out;
}

/** A home row's time: its route finish when it was measured on the file's own route, else its whole run. */
function ghostTime(home: RunRecord): number {
  const s = home.summary;
  if (!s) return 0;
  return s.route?.completed && s.route.finishSec !== null ? s.route.finishSec : s.runSec;
}

/** One ghost by its id (the sender's run id); its events come separately (getRunEvents of homeRunId). */
export async function getGhost(db: SqlDb, ghostId: string): Promise<GhostItem | null> {
  return (await listGhosts(db)).find((g) => g.ghostId === ghostId) ?? null;
}

/** The home row of a ghost. */
async function homeOf(db: SqlDb, ghostId: string): Promise<RunRecord | null> {
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM runs WHERE source = 'friend' AND ghost_id = ? AND route_id IS NULL ORDER BY started_at, id LIMIT 1",
    [ghostId],
  );
  return row ? getRun(db, row.id) : null;
}

/**
 * The opponent of an Anywhere race against this ghost (anywhereReference): the fit on Sam's own route when
 * it fitted, else his whole run by distance. Read at the start and again at recovery: same events, same
 * code, same profile. Null when the ghost is gone or covered no distance.
 */
export async function getAnywhereReference(db: SqlDb, ghostId: string): Promise<TimeProfile | null> {
  const home = await homeOf(db, ghostId);
  return home ? homeReference(db, home) : null;
}

/**
 * Deletes a ghost: every row with its ghost id (home and placements) with their events, in one
 * transaction. Your races against it are kept, with the friend's name and time in their config. Refused
 * (GhostInUseError) during a run against it (`activeRunGhostId`, or a run against it still stored as
 * active), and while one of its rows is a route's baseline or reference.
 */
export async function deleteGhost(db: SqlDb, ghostId: string, activeRunGhostId: string | null): Promise<void> {
  if (activeRunGhostId === ghostId) throw new GhostInUseError(FINISH_FIRST);
  await db.withTransactionAsync(async () => {
    const active = await db.getAllAsync<{ config_json: string }>("SELECT config_json FROM runs WHERE status = 'active'");
    if (active.some((r) => (JSON.parse(r.config_json) as PersistedRunConfig).friend?.ghostId === ghostId)) {
      throw new GhostInUseError(FINISH_FIRST);
    }
    const used = await db.getFirstAsync<{ route: string; friend: string | null }>(
      `SELECT r.name AS route, f.name AS friend FROM routes r
         JOIN runs u ON u.id = r.baseline_run_id OR u.id = r.reference_run_id
         LEFT JOIN friends f ON f.id = u.friend_id
        WHERE u.source = 'friend' AND u.ghost_id = ? ORDER BY r.created_at, r.id LIMIT 1`,
      [ghostId],
    );
    if (used) {
      const who = possessive(used.friend ?? UNNAMED_SENDER);
      throw new GhostInUseError(`${who} ghost is the original run of ${used.route}. Make one of your runs its baseline, or delete the route, first.`);
    }
    const rows = "SELECT id FROM runs WHERE source = 'friend' AND ghost_id = ?";
    await db.runAsync(`DELETE FROM run_fixes WHERE run_id IN (${rows})`, [ghostId]);
    await db.runAsync(`DELETE FROM run_markers WHERE run_id IN (${rows})`, [ghostId]);
    await db.runAsync("DELETE FROM runs WHERE source = 'friend' AND ghost_id = ?", [ghostId]);
  });
}
