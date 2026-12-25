import type {
  Climb,
  ComparisonMode,
  PrimaryComparison,
  RouteGeometry,
  RunSummary,
  SessionEvent,
  SessionMode,
  TargetSpec,
} from '@/core';

export interface RouteRecord {
  id: string;
  name: string;
  createdAt: number;
  geometry: RouteGeometry;
  climbs: Climb[];
  elevationGain: number | null;
  /** The original baseline; only replaceBaseline changes it. */
  baselineRunId: string;
  /** The run future runs are compared against (defaults to the baseline). */
  referenceRunId: string;
  target: TargetSpec | null;
  comparisonMode: ComparisonMode;
  isSample: boolean;
}

export interface RouteListItem {
  id: string;
  name: string;
  length: number;
  elevationGain: number | null;
  /** Fastest finish among the runs that count toward bests (see listRoutes); null = none yet. */
  bestSec: number | null;
  lastRunAt: number | null;
  runCount: number;
  isSample: boolean;
  /** Friends' ghosts placed on this route (their placement rows). */
  friendGhosts: number;
  /** The friend whose ghost the route was made from ("Add as a Route"): its baseline is theirs. */
  fromFriend: string | null;
}

/** How a live run's fixes were made. */
export type RunSource = 'gps' | 'simulated';
/** A stored run's source: a live run's, or 'friend' for a friend's ghost (a home or placement row). */
export type StoredRunSource = RunSource | 'friend';

/** A friend whose ghosts you received. Recognised by the name they send (`sentKey`), shown by `name`. */
export interface FriendRecord {
  id: string;
  name: string;
  /** The cleaned sender name, lowercased: a later file with the same sender joins this friend. */
  sentKey: string;
  createdAt: number;
}

export interface PersistedRunConfig {
  mode: SessionMode; // 'distance' is a race by distance ("Anywhere" on screen)
  routeId: string | null;
  referenceRunId: string | null;
  targetFinishSec: number | null;
  primary: PrimaryComparison;
  checkpointInterval: number | null;
  source: RunSource;
  /** Stops left out of run time (absent on runs recorded before auto-pause existed = off). */
  autoPause?: boolean;
  /** Ghost negative split (%), see ghostProfile; absent = even. */
  negativeSplitPercent?: number;
  /** Which earlier run `referenceRunId` was chosen as (absent = the route's reference); 'friend' = a friend's ghost. */
  opponent?: 'reference' | 'best' | 'latest' | 'friend'; // see src/state/opponent.ts
  /** Set on a run that raced a friend's ghost, captured at the start so results keep the name if the ghost goes. */
  friend?: { ghostId: string; friendId: string; name: string; finishSec: number; distance: number; simulated: boolean };
  /** Friend rows only: the file's route name, and when the ghost was added. */
  ghost?: { routeName: string | null; addedAt: number };
}

export type RunStatus = 'active' | 'completed';

export interface RunRecord {
  id: string;
  routeId: string | null;
  mode: SessionMode; // 'distance' is a race by distance ("Anywhere" on screen)
  status: RunStatus;
  source: StoredRunSource;
  startedAt: number;
  endedAt: number | null;
  config: PersistedRunConfig;
  summary: RunSummary | null;
  /** Run time (s) at the route-end crossing; null when the run did not complete a route. */
  finishSec: number | null;
  distance: number | null;
  isSample: boolean;
  /** How hard the run felt, 1 (easy) to 10 (all out); null = not rated. See EFFORT_MAX. */
  effort: number | null;
  /** The runner's own note about the run; null = none. */
  note: string | null;
  /** Friend rows only (source 'friend'): whose ghost this is, and the ghost (the sender's run id). */
  friendId: string | null;
  ghostId: string | null;
}

/** A friend's ghost (a home or placement row): never counted as your run. */
export const isFriendRun = (r: Pick<RunRecord, 'source'>): boolean => r.source === 'friend';
/** One of your runs that raced a friend's ghost. */
export const isFriendRace = (r: Pick<RunRecord, 'config'>): boolean => r.config?.friend != null;

/** Effort is rated 1…EFFORT_MAX, as in Apple's Workout app. */
export const EFFORT_MAX = 10;
/** Longest note kept (characters). */
export const NOTE_MAX_LENGTH = 500;

export interface Settings {
  haptics: boolean;
  audioCues: boolean;
  /** Which cues to give (spoken and haptic): checkpoint and kilometre splits, ahead/behind changes, hills. */
  cueSplits: boolean;
  cueStatusChanges: boolean;
  cueHills: boolean;
  cueThresholdSec: number;
  cueCooldownSec: number;
  appearance: 'system' | 'dark' | 'light';
  runScreenAlwaysDark: boolean;
  keepAwake: boolean;
  liveActivity: boolean;
  defaultPrimary: PrimaryComparison;
  checkpointInterval: 'auto' | 100 | 250 | 500 | 1000;
  autoPause: boolean;
  /** Seconds counted down before a run starts; 0 = start at once. */
  countdownSec: 0 | 3 | 5;
  /**
   * iOS has offered the upgrade to Always, which it does once (expo-location reports it as not yet asked
   * after every launch). Not shown in Settings.
   */
  locationAlwaysAsked: boolean;
  /** Your name on the ghosts you send, asked at the first send; null until then. */
  senderName: string | null;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  haptics: true,
  audioCues: true,
  cueSplits: true,
  cueStatusChanges: true,
  cueHills: true,
  cueThresholdSec: 5,
  cueCooldownSec: 30,
  appearance: 'system',
  runScreenAlwaysDark: true,
  keepAwake: true,
  liveActivity: true,
  defaultPrimary: 'ghost',
  checkpointInterval: 'auto',
  autoPause: false,
  countdownSec: 3,
  locationAlwaysAsked: false,
  senderName: null,
});

/**
 * A backup: every friend, route and completed run with its raw events. Version 2 added the friends (a
 * version 1 file reads with none) and friend rows; parseBackup reads both.
 */
export interface Backup {
  version: 1 | 2;
  exportedAt: number;
  friends: FriendRecord[];
  routes: RouteRecord[];
  runs: (RunRecord & { events: SessionEvent[] })[];
}
