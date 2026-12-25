import {
  RunSession,
  SENDER_MAX,
  UNNAMED_SENDER,
  cleanName,
  ghostFileName,
  ghostFileText,
  parseGhostFile,
  type GhostRoute,
  type SessionEvent,
} from '@/core';
import { getRoute, getRun, getRunEvents, isFriendRun, type RunRecord, type SqlDb } from '@/data';

/** Fixes may come up to this long before the start in a ghost file (ms): an older one is a stale fix iOS delivered first. */
const BEFORE_START_MS = 60_000;

/** Whether a run can be sent as a ghost: your own completed runs, not sample runs or friends' ghosts. */
export function canSendRun(run: RunRecord): boolean {
  return run.status === 'completed' && !run.isSample && !isFriendRun(run);
}

/**
 * Builds the ghost file of one of your runs: its raw events, its own auto-pause and simulated flags, its
 * finish time, your name, and its route when it completed one (else null). Nothing else: no notes,
 * effort, target or other runs (ghostFileText writes only the format's fields). The file is checked as a
 * friend's phone will check it, so a run that couldn't be opened there is refused here.
 */
export async function buildGhostFile(db: SqlDb, runId: string, sender: string): Promise<{ text: string; fileName: string }> {
  const run = await getRun(db, runId);
  if (!run || !canSendRun(run)) throw new Error('Only your own finished runs can be sent as a ghost.');
  const name = cleanName(sender, SENDER_MAX) || UNNAMED_SENDER;
  const all = await getRunEvents(db, runId);
  const start = all.find((e) => e.type === 'start');
  if (!start) throw new Error('This run can’t be sent as a ghost.');
  // a fix from before the run (iOS may hand over a stale one first) isn't part of it
  const events: SessionEvent[] = all.filter((e) => e.type !== 'fix' || e.fix.t >= start.t - BEFORE_START_MS);
  const autoPause = run.config.autoPause ?? false;
  let route: GhostRoute | null = null;
  let finishSec: number;
  const finished = run.summary?.route;
  const stored = run.routeId !== null && finished?.completed && finished.finishSec !== null ? await getRoute(db, run.routeId) : null;
  if (stored && finished?.finishSec != null) {
    route = { name: stored.name, geometry: stored.geometry, climbs: stored.climbs };
    finishSec = finished.finishSec;
  } else {
    // without a route, a ghost's time is the whole run's
    finishSec = RunSession.replay({ mode: 'record', autoPause }, events).summary().runSec;
  }
  const text = ghostFileText({
    sender: name,
    run: { id: run.id, startedAt: start.t, finishSec, autoPause, simulated: run.source === 'simulated', events },
    route,
  });
  if (!parseGhostFile(text).ok) throw new Error('This run can’t be sent as a ghost.');
  return { text, fileName: ghostFileName(name, route?.name ?? null, run.summary?.distance ?? run.distance ?? 0, start.t) };
}
