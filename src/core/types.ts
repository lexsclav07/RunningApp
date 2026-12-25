/**
 * Core data contracts for the Ghost Pace engine.
 * Units: metres, seconds (float), sec/km. Timestamps (`GpsFix.t`, events) are epoch milliseconds.
 * Advantages are positive when the runner is ahead.
 */
import type { Effort } from './records';

export interface LatLon { lat: number; lon: number }
export interface GpsFix {
  t: number;              // epoch ms (device timestamp of the fix)
  lat: number; lon: number;
  hAcc: number | null;    // horizontal accuracy, m
  alt: number | null;     // altitude, m
  vAcc: number | null;    // vertical accuracy, m
  speed: number | null;   // m/s; null or < 0 = unavailable
  course: number | null;  // deg clockwise from north; null or < 0 = unavailable
}
export type GpsQuality = 'good' | 'fair' | 'poor' | 'none';
export interface RoutePoint extends LatLon { d: number; ele: number | null }   // d = cumulative metres
export interface RouteGeometry { points: RoutePoint[]; length: number; isLoop: boolean; elevationReliable: boolean }
/** Run time (s) at route progress (m). d[0]=0, t[0]=0, d strictly increasing, t non-decreasing, last d = route length. */
export interface TimeProfile { d: number[]; t: number[] }
export interface Climb { startD: number; endD: number; gain: number; avgGrade: number; maxGrade: number }
/** Time over one climb (from its start to its top) in a run, against the fastest previous time on it. */
export interface ClimbResult {
  /** Position in the route's climb list. */
  index: number;
  startD: number;
  endD: number;
  sec: number;
  /** Run time (s) at the top of the climb. */
  topSec: number;
  /** Fastest earlier time on this climb; null on a first attempt. */
  bestSec: number | null;
  /** Beat the previous best (false on a first attempt). */
  isBest: boolean;
}
export type MatchState = 'acquiring' | 'onRoute' | 'offRoute' | 'lost';
export interface MatchResult { state: MatchState; progress: number; offset: number | null; atFinish: boolean }
export type TargetSpec = (
  | { kind: 'finishTime'; seconds: number }
  | { kind: 'improvementSeconds'; seconds: number }
  | { kind: 'improvementPercent'; percent: number }
) & {
  /** Ghost pacing: the second half this much (%) faster than the first, relative to the reference. 0/absent = even. */
  negativeSplitPercent?: number;
};
export type ComparisonMode = 'baseline' | 'ghost' | 'both';
export type PrimaryComparison = 'ghost' | 'baseline';
export type AdvantageStatus = 'ahead' | 'behind' | 'onTarget';
export interface Checkpoint { index: number; d: number; targetElapsed: number; targetSplit: number; referenceElapsed: number }
export interface SplitResult extends Checkpoint {
  actualElapsed: number; actualSplit: number;
  splitDiff: number;       // targetSplit − actualSplit (positive = faster than target split)
  cumulativeDiff: number;  // targetElapsed − actualElapsed (positive = ahead)
}
export interface RequiredPace { status: 'ok' | 'atRisk' | 'missed' | 'unavailable'; secPerKm: number | null; remainingSec: number; remainingM: number }
/** The append-only run log; replaying it through `RunSession` reproduces the run deterministically. */
export type SessionEvent =
  | { type: 'start'; t: number } | { type: 'pause'; t: number } | { type: 'resume'; t: number }
  | { type: 'finish'; t: number } | { type: 'fix'; fix: GpsFix };
export interface ComparisonReading { advantage: number; status: AdvantageStatus }
/**
 * 'record': a new route. 'route': a run matched along a saved route against a reference. 'distance': a
 * race by distance anywhere ("Anywhere" on screen): progress is the distance run, and the race ends at
 * the reference's last distance.
 */
export type SessionMode = 'record' | 'route' | 'distance';
export interface SessionConfig {
  mode: SessionMode;
  route?: { geometry: RouteGeometry; climbs: Climb[] };   // required when mode = 'route'
  /** Required when mode = 'route' (run time vs route progress) or 'distance' (run time vs distance run). */
  reference?: TimeProfile;
  climbBests?: (number | null)[];     // fastest earlier time per route climb (aligned with route.climbs)
  routeBestSec?: number | null;       // fastest earlier finish on this route, for "new best" at the finish
  autoPause?: boolean;                // leave detected stops out of run time (default off)
  targetFinishSec?: number | null;    // ghost target; null/undefined = no ghost
  negativeSplitPercent?: number;      // ghost pacing (see ghostProfile); default 0 = even
  primary?: PrimaryComparison;        // default: 'ghost' if target else 'baseline'
  checkpointInterval?: number;        // default checkpointInterval(route length)
}
export interface LiveSnapshot {
  phase: 'idle' | 'running' | 'paused' | 'finished';
  mode: SessionMode;
  startedAt: number | null;           // epoch ms
  runSec: number; movingSec: number; wallSec: number;
  /** The clock is auto-paused at a stop (only with SessionConfig.autoPause). */
  autoPaused: boolean;
  distance: number;                   // filtered GPS distance actually run, m
  paceSecPerKm: number | null;        // smoothed current pace; null when stopped/unknown
  avgPaceSecPerKm: number | null;
  /** The latest whole kilometre run and its split time (s); null before the first. */
  lastKm: { km: number; splitSec: number } | null;
  gps: { quality: GpsQuality; accuracy: number | null; lastFixAgeSec: number | null };
  /**
   * The race: along the route in route mode; in distance mode progress is the distance run (≤ length,
   * the reference's distance), the match is 'onRoute' from the first fix, and there are no climbs.
   */
  route: null | {
    match: MatchState; progress: number; length: number; remaining: number; offset: number | null;
    finishedSec: number | null;       // run time at route-end crossing
    /** Fastest earlier finish on this route (SessionConfig.routeBestSec); null if none. */
    previousBestSec: number | null;
    reliable: boolean;                // onRoute && gps good/fair && last fix ≤ 5 s old
    baseline: ComparisonReading | null;
    ghost: (ComparisonReading & { targetFinishSec: number }) | null;
    primary: PrimaryComparison;
    nextCheckpoint: { index: number; d: number; distanceTo: number; targetElapsed: number; targetSplit: number } | null;
    lastSplit: SplitResult | null;
    required: RequiredPace | null;    // only when a ghost target exists
    projectedFinishSec: number | null; // estimate
    upcomingClimb: { distanceTo: number; climb: Climb; bestSec: number | null } | null;
    /** The most recently completed climb in this run. */
    lastClimb: ClimbResult | null;
  };
}
export interface RunSummary {
  startedAt: number; endedAt: number;
  runSec: number; movingSec: number; wallSec: number;
  distance: number; avgPaceSecPerKm: number | null;
  pauses: { start: number; end: number }[];
  /** Run time left out by auto-pause, s (absent in summaries saved before v1.1). */
  autoPausedSec?: number;
  /** Time (s) of each whole kilometre (absent in summaries saved before v1.2). */
  kmSplits?: number[];
  /** Fastest time over each record distance within this run (absent before v1.2). */
  bestEfforts?: Effort[];
  gps: { fixes: number; accepted: number; meanAccuracy: number | null; poorFraction: number; gaps: number; longestGapSec: number };
  elevation: { gain: number; loss: number } | null;
  route: null | {
    completed: boolean; finishSec: number | null;
    profile: TimeProfile;                       // progress vs run time; usable as a future reference only if completed
    splits: SplitResult[];
    climbs?: ClimbResult[];                     // climbs timed in this run (absent in summaries saved before v1.1)
    previousBestSec?: number | null;            // fastest finish on the route before this run (absent before v1.2)
    baselineFinalAdvantage: number | null; ghostFinalAdvantage: number | null;
    baselineSeries: { d: number; advantage: number }[];   // ≤ 200 points, for charts
    ghostSeries: { d: number; advantage: number }[];
    offRouteSec: number;
    /**
     * Distance run (m) before the first reading on the route, minus that reading's progress: how far
     * before the route start the run began (negative when it began past the start). Absent when no
     * reading was on the route, and in summaries saved before friend ghosts.
     */
    leadInM?: number;
  };
}
