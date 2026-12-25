import {
  CueEngine,
  PassDetector,
  RunSession,
  UNNAMED_SENDER,
  finishTime,
  possessive,
  gapScale,
  primaryReading,
  checkpointInterval as autoCheckpointInterval,
  climbBests,
  targetFinishOrNull,
  toLiveActivityPayload,
  type Cue,
  type CueOptions,
  type GapTrail,
  type GpsFix,
  type LiveActivityPayload,
  type LiveSnapshot,
  type Pass,
  type PrimaryComparison,
  type RunSummary,
  type SessionConfig,
  type SessionEvent,
} from '@/core';
import {
  appendEvents,
  completeRun,
  createActiveRun,
  discardRun,
  getActiveRun,
  getAnywhereReference,
  getFriend,
  getGhost,
  getRoute,
  getRun,
  getRunProfile,
  getSettings,
  isFriendRun,
  listRuns,
  newId,
  setReferenceRun,
  setRunConfig,
  type PersistedRunConfig,
  type RunSource,
  type Settings,
  type SqlDb,
} from '@/data';

import { countedRuns } from './counted-runs';
import { opponentRunId, type Opponent } from './opponent';
import { anywhereTitle } from './start-link';

export type TapKind = 'start' | 'pause' | 'resume' | 'finish';

/** Everything platform-specific the controller uses, injected so it can be tested without a phone. */
export interface RunControllerDeps {
  db: () => Promise<SqlDb>;
  /** Starts/stops OS location delivery; fixes come back through ingestFixes. */
  location: { start(onFixes: (fixes: GpsFix[]) => void): Promise<'background' | 'foreground'>; stop(): Promise<void> };
  feedback: { play(cues: Cue[], settings: Settings): void; tap(kind: TapKind, settings: Settings): void };
  liveActivity: { start(p: LiveActivityPayload): void; update(p: LiveActivityPayload): void; end(p: LiveActivityPayload | null): void };
  keepAwake: { on(): void; off(): void };
  now: () => number;
  /** Optional 1 Hz ticker (setInterval in the app); returns a stop function. */
  ticker?: (fn: () => void) => () => void;
  /** Called after anything is written, so data views can refresh. */
  onDataChanged?: () => void;
}

export interface ControllerState {
  status: 'idle' | 'active';
  runId: string | null;
  mode: 'record' | 'route' | 'distance' | null;
  routeId: string | null;
  routeName: string | null;
  source: RunSource;
  /** 'foreground' = only "While Using" permission: tracking stops when the app leaves the screen. */
  tracking: 'background' | 'foreground' | 'simulated' | null;
  hasBaselineAndGhost: boolean;
  /** The primary comparison's gap over the run so far; null in record mode. */
  trail: GapTrail | null;
  /** Half-range (s) shared by the graph and the meter. */
  gapScale: number;
  /** The latest time you passed the ghost or it passed you; null before the first. */
  lastPass: Pass | null;
  /** Finish time (s) of the run being raced, unscaled; null in record mode. */
  referenceFinishSec: number | null;
  /** The ghost's target finish time (s); null without a target. Known before the first reading. */
  targetFinishSec: number | null;
  /** The earlier run of yours this route run races; null in record mode and in a friend race. */
  opponent: Opponent | null;
  /**
   * The friend this run races (on a route or Anywhere), with their current name, their time and distance
   * raced, and their ghost's id (the ghost can't be deleted during the run); null otherwise.
   */
  friend: { ghostId: string; name: string; finishSec: number; distance: number; simulated: boolean } | null;
  snapshot: LiveSnapshot | null;
}

export interface StartRunOptions {
  /** 'distance' races a friend's ghost by distance anywhere ("Anywhere" on screen). */
  mode: 'record' | 'route' | 'distance';
  routeId?: string;
  /** A friend's ghost (its ghost id): with 'route' its placement on routeId; with 'distance' required. */
  friendGhostId?: string;
  /** Ghost target finish time (s); undefined = use the route's saved target; null = no ghost. */
  targetFinishSec?: number | null;
  /** Ghost negative split (%); undefined = the route's saved target pacing. */
  negativeSplitPercent?: number;
  /** The earlier run to race (default: the route's reference); the route's saved reference is unchanged. */
  opponent?: Opponent;
  primary?: PrimaryComparison;
  source?: RunSource;
}

const IDLE: ControllerState = {
  status: 'idle',
  runId: null,
  mode: null,
  routeId: null,
  routeName: null,
  source: 'gps',
  tracking: null,
  hasBaselineAndGhost: false,
  trail: null,
  gapScale: 10,
  lastPass: null,
  referenceFinishSec: null,
  targetFinishSec: null,
  opponent: null,
  friend: null,
  snapshot: null,
};

/** The cue engine's options from the Feedback settings, naming the friend raced, if any. */
export function cueOptions(settings: Settings, friendName?: string | null): CueOptions {
  return {
    thresholdSec: settings.cueThresholdSec,
    cooldownSec: settings.cueCooldownSec,
    checkpoints: settings.cueSplits,
    statusChanges: settings.cueStatusChanges,
    hills: settings.cueHills,
    ...(friendName ? { opponentName: friendName } : {}),
  };
}

const GHOST_GONE = 'That ghost is no longer here.';

/** Events are written at least this often (s) and whenever this many are pending. */
const FLUSH_INTERVAL_SEC = 5;
const FLUSH_EVENTS = 10;
/** Live Activity updates are at least this far apart (s) unless the comparison status changes. */
const LIVE_ACTIVITY_INTERVAL_SEC = 5;
/** A run whose last record is older than this (s) when the app reopens it is paused at that record. */
const STALE_RUN_SEC = 600;

interface Active {
  runId: string;
  session: RunSession;
  persisted: PersistedRunConfig;
  routeName: string;
  /** The friend raced, by their name now (it was captured at the start too, in persisted.friend). */
  friendName: string | null;
  settings: Settings;
  cues: CueEngine;
  pending: SessionEvent[];
  lastFlushMs: number;
  lastFixT: number;
  lastActivityMs: number;
  lastActivityKey: string;
  stopTicker: (() => void) | null;
  tracking: ControllerState['tracking'];
  passes: PassDetector;
  lastPass: Pass | null;
  referenceFinishSec: number | null;
}

/**
 * Owns the active run: applies events to a RunSession, persists them incrementally (so an interrupted
 * run loses at most a few seconds), drives cues, keep-awake and the Live Activity, and publishes
 * snapshots for useSyncExternalStore. Every public operation runs through one queue, so GPS batches
 * from the background task, button taps and recovery never interleave.
 */
export class RunController {
  private state: ControllerState = IDLE;
  private active: Active | null = null;
  private readonly listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: RunControllerDeps) {}

  getSnapshot = (): ControllerState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  startRun(opts: StartRunOptions): Promise<void> {
    return this.enqueue(async () => {
      if (this.active) throw new Error('A run is already in progress.');
      const db = await this.deps.db();
      const settings = await getSettings(db);
      const source = opts.source ?? 'gps';
      let persisted: PersistedRunConfig = {
        mode: opts.mode,
        routeId: null,
        referenceRunId: null,
        targetFinishSec: null,
        primary: 'baseline',
        checkpointInterval: settings.checkpointInterval === 'auto' ? null : settings.checkpointInterval,
        source,
        autoPause: settings.autoPause,
      };
      if (opts.mode === 'distance') {
        persisted = await this.distanceRace(db, persisted, opts.friendGhostId);
      } else if (opts.mode === 'route') {
        if (!opts.routeId) throw new Error('Choose a route first.');
        const route = await getRoute(db, opts.routeId);
        if (!route) throw new Error('That route no longer exists.');
        const opponent = opts.opponent ?? 'reference';
        let referenceRunId: string;
        if (opts.friendGhostId !== undefined) {
          const ghost = await getGhost(db, opts.friendGhostId);
          if (!ghost) throw new Error(GHOST_GONE);
          const placement = ghost.placements.find((p) => p.routeId === route.id);
          if (!placement) throw new Error(`${possessive(ghost.friendName)} ghost isn’t on this route any more.`);
          referenceRunId = placement.runId;
        } else {
          referenceRunId = opponentRunId(route, await listRuns(db, { routeId: route.id, status: 'completed' }), opponent);
        }
        const reference = await getRunProfile(db, referenceRunId);
        if (!reference) throw new Error('This route has no usable reference run.');
        const refFinish = finishTime(reference);
        const raced = await getRun(db, referenceRunId);
        // without an explicit target, the route's saved target applies unless it compares with the reference only
        const target =
          opts.targetFinishSec !== undefined
            ? opts.targetFinishSec
            : route.target && route.comparisonMode !== 'baseline'
              ? targetFinishOrNull(refFinish, route.target)
              : null;
        const leadWith: PrimaryComparison = route.comparisonMode === 'ghost' ? 'ghost' : settings.defaultPrimary;
        persisted =
          raced && isFriendRun(raced)
            ? {
                // a race is a friend race when the run raced is a friend's, whatever chose it (on a route made
                // from Sam's ghost, the reference is Sam). You race Sam as Sam ran: no target, no compare. The
                // explicit null keeps the route's saved target off his time.
                ...persisted,
                routeId: route.id,
                referenceRunId,
                opponent: 'friend',
                friend: {
                  ghostId: raced.ghostId ?? '',
                  friendId: raced.friendId ?? '',
                  name: (raced.friendId ? (await getFriend(db, raced.friendId))?.name : undefined) ?? UNNAMED_SENDER,
                  finishSec: refFinish,
                  distance: route.geometry.length,
                  simulated: raced.config.source === 'simulated',
                },
                targetFinishSec: null,
                negativeSplitPercent: 0,
                primary: 'baseline',
              }
            : {
                ...persisted,
                routeId: route.id,
                referenceRunId,
                opponent,
                targetFinishSec: target,
                negativeSplitPercent: target !== null ? (opts.negativeSplitPercent ?? route.target?.negativeSplitPercent ?? 0) : 0,
                primary: opts.primary ?? (target !== null ? leadWith : 'baseline'),
              };
      }
      const { config, routeName, friendName } = await this.sessionConfig(db, persisted);
      const runId = newId();
      const startedAt = this.deps.now();
      const session = new RunSession(config);
      const start: SessionEvent = { type: 'start', t: startedAt };
      session.apply(start);
      await createActiveRun(db, { id: runId, startedAt, config: persisted });
      try {
        await appendEvents(db, runId, [start]);
        this.active = this.makeActive(runId, session, config, persisted, { routeName, friendName }, settings, startedAt);
        this.startTicking();
        await this.startLocation();
      } catch (e) {
        // a start that failed (no location access, storage) leaves no run behind, so the next Start works
        await this.teardown();
        await discardRun(db, runId).catch(() => undefined);
        throw e;
      }
      this.deps.feedback.tap('start', settings);
      if (settings.liveActivity) this.safe(() => this.deps.liveActivity.start(this.payload()));
      this.publish();
      this.deps.onDataChanged?.();
    });
  }

  /** Applies a batch of fixes (from the background task, the foreground watch or the simulator). */
  ingestFixes(fixes: GpsFix[]): Promise<void> {
    return this.enqueue(async () => {
      if (!this.active) await this.recoverInner();
      const a = this.active;
      if (!a) return;
      const fresh = [...fixes].sort((x, y) => x.t - y.t).filter((f) => f.t > a.lastFixT);
      for (const fix of fresh) {
        const e: SessionEvent = { type: 'fix', fix };
        a.session.apply(e);
        a.pending.push(e);
        a.lastFixT = fix.t;
      }
      if (fresh.length === 0) return;
      const now = this.deps.now();
      if (a.pending.length >= FLUSH_EVENTS || (now - a.lastFlushMs) / 1000 >= FLUSH_INTERVAL_SEC) await this.flush();
      this.afterChange();
    });
  }

  pause(): Promise<void> {
    return this.marker('pause');
  }

  resume(): Promise<void> {
    return this.marker('resume');
  }

  /** Ends the run and saves it. In record mode the run is saved without a route until the user names it. */
  finish(): Promise<{ runId: string; summary: RunSummary }> {
    return this.enqueue(async () => {
      const a = this.requireActive();
      // after a failed save the finish is already applied (and pending): a retry writes that one
      if (a.session.snapshot().phase !== 'finished') {
        const e: SessionEvent = { type: 'finish', t: Math.max(this.deps.now(), a.lastFixT) };
        a.session.apply(e);
        a.pending.push(e);
      }
      await this.flush();
      const summary = a.session.summary();
      const db = await this.deps.db();
      // in distance mode finish_sec is the crossing (null when not reached) and distance_m your whole run
      await completeRun(db, a.runId, summary, a.persisted.routeId);
      await this.autoReference(db, a, summary).catch(() => undefined); // the run is saved either way
      this.deps.feedback.tap('finish', a.settings);
      this.safe(() => this.deps.liveActivity.end(this.payload()));
      await this.teardown();
      this.deps.onDataChanged?.();
      return { runId: a.runId, summary };
    });
  }

  /** Throws the active run away (after the UI's confirmation). */
  discard(): Promise<void> {
    return this.enqueue(async () => {
      const a = this.requireActive();
      this.safe(() => this.deps.liveActivity.end(null));
      await this.teardown();
      await discardRun(await this.deps.db(), a.runId);
      this.deps.onDataChanged?.();
    });
  }

  setPrimary(p: PrimaryComparison): void {
    if (!this.active) return;
    this.active.session.setPrimary(p);
    this.active.persisted = { ...this.active.persisted, primary: p };
    // stored, so a run recovered after a crash or iOS termination still leads with it
    const { runId, persisted } = this.active;
    void this.enqueue(async () => setRunConfig(await this.deps.db(), runId, persisted)).catch(() => undefined);
    // the other comparison may have you on the other side, which is not a pass
    this.active.passes.reset();
    this.active.cues.resetSide();
    this.active.lastPass = null;
    this.afterChange();
  }

  /** Restores a run interrupted by a crash or iOS termination, replaying its stored events. */
  recover(): Promise<boolean> {
    return this.enqueue(() => this.recoverInner());
  }

  /** Starts GPS for a run that has none: location access was off when it was recovered (call on app foreground). */
  retryTracking(): Promise<void> {
    return this.enqueue(async () => {
      const a = this.active;
      if (!a || a.tracking !== null) return;
      await this.startLocation().catch(() => undefined);
      if (a.tracking !== null) this.publish();
    });
  }

  /** Advances the clock between fixes (1 Hz while the app is on screen). */
  tick(): void {
    if (!this.active) return;
    this.active.session.tick(this.deps.now());
    this.afterChange();
  }

  // ---- internals ----

  private marker(type: 'pause' | 'resume'): Promise<void> {
    return this.enqueue(async () => {
      const a = this.requireActive();
      const phase = a.session.snapshot().phase;
      if ((type === 'pause' && phase !== 'running') || (type === 'resume' && phase !== 'paused')) return;
      const e: SessionEvent = { type, t: Math.max(this.deps.now(), a.lastFixT) };
      a.session.apply(e);
      a.pending.push(e);
      await this.flush();
      this.deps.feedback.tap(type, a.settings);
      this.afterChange(true);
    });
  }

  private async recoverInner(): Promise<boolean> {
    if (this.active) return true;
    const db = await this.deps.db();
    const found = await getActiveRun(db);
    if (!found) return false;
    if (found.events.length === 0) {
      // the app ended between writing the run and its start: nothing was recorded
      await discardRun(db, found.run.id);
      return this.recoverInner();
    }
    const settings = await getSettings(db);
    const persisted = found.run.config;
    const { config, routeName, friendName } = await this.sessionConfig(db, persisted);
    const session = RunSession.replay(config, found.events);
    session.setPrimary(persisted.primary);
    const lastFixT = found.events.reduce((m, e) => (e.type === 'fix' ? Math.max(m, e.fix.t) : m), -Infinity);
    const now = this.deps.now();
    const a = this.makeActive(found.run.id, session, config, persisted, { routeName, friendName }, settings, now);
    this.active = a;
    a.lastFixT = lastFixT;
    // the replayed cue state starts fresh; prime it so past events are not announced again
    a.cues.evaluate(session.snapshot());
    // Stopped long ago (a dead battery, a force-quit): the run waits, paused where its record ends, rather
    // than counting the time until the app was reopened. A short gap (an iOS relaunch) runs on.
    const lastT = found.events.reduce((m, e) => Math.max(m, e.type === 'fix' ? e.fix.t : e.t), -Infinity);
    if (session.snapshot().phase === 'running' && now - lastT > STALE_RUN_SEC * 1000) {
      const pause: SessionEvent = { type: 'pause', t: lastT };
      session.apply(pause);
      a.pending.push(pause);
      await this.flush().catch(() => undefined); // kept pending for the next write
    }
    this.startTicking();
    // without location access (an "Allow Once" that expired, Location Services off) the run is still shown,
    // to finish or discard; retryTracking picks GPS up again once it's allowed
    await this.startLocation().catch(() => undefined);
    this.publish();
    return true;
  }

  /**
   * The persisted Anywhere race for a friend's ghost: Sam's ghost by its id, raced by distance with your
   * auto-pause setting for your run (his flag comes from his row). Its friend is captured now, with his
   * time and distance from the Anywhere reference (the stored fit on his own route, or his whole run).
   */
  private async distanceRace(db: SqlDb, base: PersistedRunConfig, ghostId: string | undefined): Promise<PersistedRunConfig> {
    if (ghostId === undefined) throw new Error('Choose a friend’s ghost first.');
    const ghost = await getGhost(db, ghostId);
    if (!ghost) throw new Error(GHOST_GONE);
    const reference = await getAnywhereReference(db, ghostId);
    if (!reference || !ghost.anywhere) throw new Error(`${possessive(ghost.friendName)} ghost is too short to race.`);
    return {
      mode: 'distance',
      routeId: null,
      referenceRunId: ghost.homeRunId,
      opponent: 'friend',
      friend: {
        ghostId,
        friendId: ghost.friendId,
        name: ghost.friendName,
        finishSec: finishTime(reference),
        distance: reference.d[reference.d.length - 1],
        simulated: ghost.simulated,
      },
      targetFinishSec: null,
      primary: 'baseline',
      checkpointInterval: base.checkpointInterval,
      source: base.source,
      autoPause: base.autoPause,
    };
  }

  /**
   * The session for a persisted run, at the start and again at recovery, so both race the same numbers.
   * The distance branch comes before the recording one: a recovered Anywhere race (which has no route)
   * must never become a recording.
   */
  private async sessionConfig(
    db: SqlDb,
    p: PersistedRunConfig,
  ): Promise<{ config: SessionConfig; routeName: string; friendName: string | null }> {
    const autoPause = p.autoPause ?? false;
    // the friend's name now, or as captured at the start if they've gone
    const friendName = p.friend ? ((await getFriend(db, p.friend.friendId))?.name ?? p.friend.name) : null;
    if (p.mode === 'distance') {
      const reference = p.friend ? await getAnywhereReference(db, p.friend.ghostId) : null;
      if (!reference) throw new Error('The ghost this run races is missing.');
      return {
        routeName: anywhereTitle(friendName ?? UNNAMED_SENDER),
        friendName,
        config: {
          mode: 'distance',
          reference,
          autoPause,
          primary: 'baseline',
          checkpointInterval: p.checkpointInterval ?? autoCheckpointInterval(reference.d[reference.d.length - 1]),
        },
      };
    }
    if (p.mode === 'record' || !p.routeId) return { config: { mode: 'record', autoPause }, routeName: 'New route', friendName: null };
    const route = await getRoute(db, p.routeId);
    const reference = p.referenceRunId ? await getRunProfile(db, p.referenceRunId) : null;
    if (!route || !reference) throw new Error('The route or its reference run is missing.');
    // fastest earlier time on each hill, from the completed runs that count on this route (no simulated ones on a real route)
    const history = countedRuns(route, await listRuns(db, { routeId: route.id, status: 'completed' }));
    const profiles = history.flatMap((r) => (r.summary?.route ? [r.summary.route.profile] : []));
    const finishes = history.flatMap((r) => (r.finishSec !== null && r.finishSec > 0 ? [r.finishSec] : []));
    return {
      routeName: route.name,
      friendName,
      config: {
        mode: 'route',
        route: { geometry: route.geometry, climbs: route.climbs },
        reference,
        climbBests: climbBests(profiles, route.climbs),
        routeBestSec: finishes.length > 0 ? Math.min(...finishes) : null,
        autoPause,
        targetFinishSec: p.targetFinishSec,
        negativeSplitPercent: p.negativeSplitPercent ?? 0,
        primary: p.primary,
        checkpointInterval: p.checkpointInterval ?? autoCheckpointInterval(route.geometry.length),
      },
    };
  }

  /**
   * After your first completed GPS run on a route whose reference is a friend's ghost (one made from Sam's
   * ghost), that run becomes the route's reference: "Reference" is then your own ghost, and Sam stays under
   * Friends' Ghosts. The baseline, the route's original run, stays Sam's.
   */
  private async autoReference(db: SqlDb, a: Active, summary: RunSummary): Promise<void> {
    const routeId = a.persisted.routeId;
    if (a.persisted.mode !== 'route' || routeId === null || a.persisted.source !== 'gps' || !summary.route?.completed) return;
    const route = await getRoute(db, routeId);
    const reference = route ? await getRun(db, route.referenceRunId) : null;
    if (reference && isFriendRun(reference)) await setReferenceRun(db, routeId, a.runId);
  }

  private makeActive(
    runId: string,
    session: RunSession,
    config: SessionConfig,
    persisted: PersistedRunConfig,
    names: { routeName: string; friendName: string | null },
    settings: Settings,
    now: number,
  ): Active {
    return {
      runId,
      session,
      persisted,
      routeName: names.routeName,
      friendName: names.friendName,
      settings,
      cues: new CueEngine(cueOptions(settings, names.friendName)),
      pending: [],
      lastFlushMs: now,
      lastFixT: -Infinity,
      lastActivityMs: -Infinity,
      lastActivityKey: '',
      stopTicker: null,
      tracking: null,
      passes: new PassDetector(),
      lastPass: null,
      referenceFinishSec: config.reference ? finishTime(config.reference) : null,
    };
  }

  /** Keep-awake and the clock ticker; location is started separately (startLocation), as it can fail. */
  private startTicking(): void {
    const a = this.active;
    if (!a) return;
    if (a.settings.keepAwake) this.safe(() => this.deps.keepAwake.on());
    a.stopTicker = this.deps.ticker?.(() => this.tick()) ?? null;
  }

  /** Starts location delivery for a GPS run; `tracking` stays null if it fails (no location access). */
  private async startLocation(): Promise<void> {
    const a = this.active;
    if (!a) return;
    if (a.persisted.source !== 'gps') {
      a.tracking = 'simulated';
      return;
    }
    a.tracking = await this.deps.location.start((fixes) => void this.ingestFixes(fixes));
  }

  private async teardown(): Promise<void> {
    const a = this.active;
    if (!a) return;
    a.stopTicker?.();
    if (a.persisted.source === 'gps') await this.deps.location.stop().catch(() => undefined);
    this.safe(() => this.deps.keepAwake.off());
    this.active = null;
    this.state = IDLE;
    this.emit();
  }

  private async flush(): Promise<void> {
    const a = this.active;
    if (!a || a.pending.length === 0) return;
    const batch = a.pending;
    a.pending = [];
    a.lastFlushMs = this.deps.now();
    try {
      await appendEvents(await this.deps.db(), a.runId, batch);
    } catch (e) {
      // nothing of the batch was written (one transaction): keep it for the next write
      a.pending = batch.concat(a.pending);
      throw e;
    }
  }

  /** Cues, Live Activity and listeners after the session changed. */
  private afterChange(forceActivity = false): void {
    const a = this.active;
    if (!a) return;
    const snap = a.session.snapshot();
    const cues = a.cues.evaluate(snap);
    if (cues.length > 0) this.safe(() => this.deps.feedback.play(cues, a.settings));
    if (a.settings.liveActivity) {
      const p = this.payload();
      // an auto-pause stops or restarts the Lock Screen timer, so it's sent at once like a manual pause
      const key = `${snap.phase}|${snap.autoPaused}|${p.status}`;
      const now = this.deps.now();
      if (forceActivity || key !== a.lastActivityKey || (now - a.lastActivityMs) / 1000 >= LIVE_ACTIVITY_INTERVAL_SEC) {
        a.lastActivityKey = key;
        a.lastActivityMs = now;
        this.safe(() => this.deps.liveActivity.update(p));
      }
    }
    this.publish();
  }

  private payload(): LiveActivityPayload {
    const a = this.active as Active;
    return toLiveActivityPayload(a.session.snapshot(), a.routeName, a.friendName);
  }

  private publish(): void {
    const a = this.active;
    if (!a) return;
    const snap = a.session.snapshot();
    const primary = primaryReading(snap);
    const advantage = primary?.reading?.advantage ?? null;
    const trail = primary ? a.session.trail(primary.kind) : null;
    if (snap.phase === 'running') {
      a.lastPass = a.passes.update(advantage, snap.route?.reliable ?? false, snap.runSec) ?? a.lastPass;
    }
    this.state = {
      status: 'active',
      runId: a.runId,
      mode: a.persisted.mode,
      routeId: a.persisted.routeId,
      routeName: a.routeName,
      source: a.persisted.source,
      tracking: a.tracking,
      // a friend race has no target, so no ghost to switch to
      hasBaselineAndGhost: !a.persisted.friend && snap.route !== null && snap.route.ghost !== null,
      trail,
      gapScale: gapScale(trail ?? { maxAhead: 0, maxBehind: 0 }, advantage),
      lastPass: a.lastPass,
      referenceFinishSec: a.referenceFinishSec,
      targetFinishSec: a.persisted.targetFinishSec,
      opponent: a.persisted.mode === 'route' && a.persisted.opponent !== 'friend' ? (a.persisted.opponent ?? 'reference') : null,
      friend: a.persisted.friend
        ? {
            ghostId: a.persisted.friend.ghostId,
            name: a.friendName ?? a.persisted.friend.name,
            finishSec: a.persisted.friend.finishSec,
            distance: a.persisted.friend.distance,
            simulated: a.persisted.friend.simulated,
          }
        : null,
      snapshot: snap,
    };
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private requireActive(): Active {
    if (!this.active) throw new Error('No run in progress.');
    return this.active;
  }

  /** Side effects (haptics, speech, Live Activity, keep-awake) must never break a run. */
  private safe(fn: () => void): void {
    try {
      fn();
    } catch {
      // ignored: feedback is best-effort
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
