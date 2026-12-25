import { ON_TARGET_BAND } from './comparison';
import { spokenDelta } from './format';
import { DEAD_HEAT_SEC } from './race';
import { primaryReading } from './session';
import type { LiveSnapshot } from './types';

export type CueKind =
  | 'checkpoint'
  | 'statusChange'
  | 'hillAhead'
  | 'offRoute'
  | 'backOnRoute'
  | 'gpsLost'
  | 'targetAtRisk'
  | 'routeComplete'
  | 'climbBest'
  | 'autoPaused'
  | 'autoResumed'
  | 'kilometre';
export type CueHaptic = 'success' | 'warning' | 'light' | 'none';
export interface Cue { kind: CueKind; text: string; haptic: CueHaptic }
export interface CueOptions {
  /** |advantage| (s) a status change must reach on the new side. */
  thresholdSec?: number;
  /** Minimum run time (s) between status-change cues. */
  cooldownSec?: number;
  /** Announce checkpoint splits (and, when recording a new route, each kilometre). */
  checkpoints?: boolean;
  /** Announce upcoming climbs and a best time on one. */
  hills?: boolean;
  /** Announce crossing from behind to ahead (and back). */
  statusChanges?: boolean;
  /**
   * The friend whose ghost you race, named in status changes ("Now 12 seconds ahead of Sam.") and the
   * finish ("You beat Sam by 12 seconds."). Checkpoint cues stay unnamed: they come often, and short wins.
   */
  opponentName?: string;
}

/** Minimum run time (s) between checkpoint cues. */
const CHECKPOINT_GAP_SEC = 20;
/** A climb is announced once it is this close (m). */
const HILL_ANNOUNCE_M = 150;
/** Minimum run time (s) between target-at-risk cues. */
const AT_RISK_GAP_SEC = 120;

/**
 * Decides which audio/haptic cues a new snapshot deserves, sparingly. Call `evaluate` with each snapshot;
 * it remembers what was announced. Nothing fires while idle or paused (state is left as it was).
 * - checkpoint: each new split, "250 metres. 12 seconds ahead." (cumulative difference to the primary
 *   comparison, the one on screen), ≥ 20 s apart;
 * - statusChange: the primary comparison crosses to the other side by ≥ thresholdSec while reliable,
 *   then a cooldown; the first side reached is noted silently, and a checkpoint cue counts as an update;
 * - hillAhead: once per climb, within 150 m of its start;
 * - offRoute / backOnRoute, gpsLost: once per transition (gpsLost only after GPS was seen);
 * - targetAtRisk: with statusChanges, at most once per 120 s; routeComplete: once, replacing the final checkpoint cue, and
 *   saying when the finish beats the route's previous best; against a friend it says who won, and in an
 *   Anywhere race (distance mode) it is "Race over." with the friend's distance;
 * - distance mode has no route and no climbs, so no off-route or hill cues;
 * - kilometre (recording a new route, which has no checkpoints): each whole kilometre with its split.
 */
export class CueEngine {
  private readonly threshold: number;
  private readonly cooldown: number;
  private readonly checkpoints: boolean;
  private readonly hills: boolean;
  private readonly statusChanges: boolean;
  private readonly opponent: string | null;

  private lastSplitIndex: number | null = null;
  private lastCheckpointCueSec: number | null = null;
  /** Side of the primary comparison last announced or noted: +1 ahead, −1 behind, 0 none yet. */
  private side = 0;
  private lastStatusCueSec: number | null = null;
  private readonly announcedClimbs = new Set<number>();
  private offRouteAnnounced = false;
  private gpsSeen = false;
  private gpsLostAnnounced = false;
  private lastRiskCueSec: number | null = null;
  private lastClimbIndex: number | null = null;
  private autoPaused = false;
  private completeAnnounced = false;
  private lastKmAnnounced = 0;

  constructor(opts: CueOptions = {}) {
    this.threshold = opts.thresholdSec ?? 5;
    this.cooldown = opts.cooldownSec ?? 30;
    this.checkpoints = opts.checkpoints ?? true;
    this.hills = opts.hills ?? true;
    this.statusChanges = opts.statusChanges ?? true;
    this.opponent = opts.opponentName?.trim() || null;
  }

  evaluate(s: LiveSnapshot): Cue[] {
    const cues: Cue[] = [];
    const r = s.route;
    if (s.phase === 'finished') {
      if (r) this.routeComplete(s, cues);
      return cues;
    }
    if (s.phase !== 'running') return cues;

    this.autoPause(s, cues);
    this.gps(s, cues);
    if (!r) {
      this.kilometre(s, cues);
      return cues;
    }
    const anywhere = s.mode === 'distance';
    this.routeComplete(s, cues);
    if (!anywhere) this.offRoute(r.match, cues);
    const checkpointFired = this.checkpoint(s, cues);
    this.status(s, checkpointFired, cues);
    this.atRisk(s, cues);
    if (!anywhere) {
      this.climbDone(s, cues);
      this.hill(s, cues);
    }
    return cues;
  }

  /** Forgets the side, so the next one is noted silently. Call when the primary comparison switches. */
  resetSide(): void {
    this.side = 0;
  }

  /** "Paused." / "Resumed." when auto-pause stops and restarts the clock. */
  private autoPause(s: LiveSnapshot, cues: Cue[]): void {
    if (s.autoPaused === this.autoPaused) return;
    this.autoPaused = s.autoPaused;
    cues.push(
      s.autoPaused
        ? { kind: 'autoPaused', text: 'Paused.', haptic: 'light' }
        : { kind: 'autoResumed', text: 'Resumed.', haptic: 'light' },
    );
  }

  /** "Kilometre 3. 5 minutes 12 seconds." — the latest kilometre's split (only the latest after a GPS gap). */
  private kilometre(s: LiveSnapshot, cues: Cue[]): void {
    const k = s.lastKm;
    if (!this.checkpoints || !k || k.km <= this.lastKmAnnounced) return;
    this.lastKmAnnounced = k.km;
    cues.push({ kind: 'kilometre', text: `Kilometre ${k.km}. ${spokenDuration(k.splitSec)}.`, haptic: 'light' });
  }

  private gps(s: LiveSnapshot, cues: Cue[]): void {
    if (s.gps.quality !== 'none') {
      this.gpsSeen = true;
      this.gpsLostAnnounced = false;
    } else if (this.gpsSeen && !this.gpsLostAnnounced) {
      this.gpsLostAnnounced = true;
      cues.push({ kind: 'gpsLost', text: 'GPS signal lost.', haptic: 'warning' });
    }
  }

  private routeComplete(s: LiveSnapshot, cues: Cue[]): void {
    const r = s.route;
    if (!r || r.finishedSec === null || this.completeAnnounced) return;
    this.completeAnnounced = true;
    if (r.lastSplit) this.lastSplitIndex = r.lastSplit.index; // the final split is part of this cue
    const adv = primaryReading(s)?.reading?.advantage;
    const delta = adv === undefined ? '' : ` ${this.opponent ? verdict(adv, this.opponent) : sentence(spokenDelta(adv))}`;
    let best = '';
    if (r.previousBestSec !== null && r.finishedSec < r.previousBestSec) {
      const gain = Math.round(r.previousBestSec - r.finishedSec);
      best = gain > 0 ? ` New best on this route, ${spokenDuration(gain)} faster.` : ' New best on this route.';
    }
    const done =
      s.mode === 'distance'
        ? `Race over. ${spokenDistance(r.length)} in ${spokenDuration(r.finishedSec)}.`
        : `Route complete in ${spokenDuration(r.finishedSec)}.`;
    cues.push({ kind: 'routeComplete', text: `${done}${delta}${best}`, haptic: 'success' });
  }

  private offRoute(match: NonNullable<LiveSnapshot['route']>['match'], cues: Cue[]): void {
    if (match === 'offRoute' && !this.offRouteAnnounced) {
      this.offRouteAnnounced = true;
      cues.push({ kind: 'offRoute', text: 'Off route.', haptic: 'warning' });
    } else if (match === 'onRoute' && this.offRouteAnnounced) {
      this.offRouteAnnounced = false;
      cues.push({ kind: 'backOnRoute', text: 'Back on route.', haptic: 'light' });
    }
  }

  private checkpoint(s: LiveSnapshot, cues: Cue[]): boolean {
    const split = s.route?.lastSplit;
    if (!split || split.index === this.lastSplitIndex) return false;
    this.lastSplitIndex = split.index;
    if (!this.checkpoints) return false;
    if (this.lastCheckpointCueSec !== null && s.runSec - this.lastCheckpointCueSec < CHECKPOINT_GAP_SEC) return false;
    this.lastCheckpointCueSec = s.runSec;
    // cumulativeDiff is to the target (the ghost when there is one, else the reference)
    const diff = s.route?.primary === 'baseline' ? split.referenceElapsed - split.actualElapsed : split.cumulativeDiff;
    cues.push({ kind: 'checkpoint', text: `${spokenDistance(split.d)}. ${sentence(spokenDelta(diff))}`, haptic: 'light' });
    return true;
  }

  private status(s: LiveSnapshot, checkpointFired: boolean, cues: Cue[]): void {
    const adv = primaryReading(s)?.reading?.advantage;
    if (adv === undefined || Math.abs(adv) < this.threshold) return;
    const side = adv > 0 ? 1 : -1;
    if (side === this.side) return;
    if (this.side === 0 || checkpointFired) {
      this.side = side; // first side reached, or just announced by the checkpoint cue
      return;
    }
    if (!s.route?.reliable) return;
    if (!this.statusChanges) {
      this.side = side; // followed silently
      return;
    }
    if (this.lastStatusCueSec !== null && s.runSec - this.lastStatusCueSec < this.cooldown) return;
    this.side = side;
    this.lastStatusCueSec = s.runSec;
    cues.push({ kind: 'statusChange', text: `Now ${this.spokenAdvantage(adv)}.`, haptic: side > 0 ? 'success' : 'warning' });
  }

  /** "12 seconds ahead", or against a friend "12 seconds ahead of Sam", "8 seconds behind Sam", "on target with Sam". */
  private spokenAdvantage(adv: number): string {
    if (!this.opponent) return spokenDelta(adv);
    const link = Math.abs(adv) < ON_TARGET_BAND ? ' with' : adv > 0 ? ' of' : '';
    return `${spokenDelta(adv)}${link} ${this.opponent}`;
  }

  private atRisk(s: LiveSnapshot, cues: Cue[]): void {
    // part of Settings' Ahead and Behind ("…and when your target is at risk")
    if (!this.statusChanges || s.route?.required?.status !== 'atRisk') return;
    if (this.lastRiskCueSec !== null && s.runSec - this.lastRiskCueSec < AT_RISK_GAP_SEC) return;
    this.lastRiskCueSec = s.runSec;
    cues.push({ kind: 'targetAtRisk', text: 'Target at risk.', haptic: 'warning' });
  }

  private hill(s: LiveSnapshot, cues: Cue[]): void {
    const up = s.route?.upcomingClimb;
    if (!this.hills || !up || up.distanceTo > HILL_ANNOUNCE_M || this.announcedClimbs.has(up.climb.startD)) return;
    this.announcedClimbs.add(up.climb.startD);
    const gain = Math.round(up.climb.gain);
    const over = Math.round(up.climb.endD - up.climb.startD);
    const best = up.bestSec != null ? ` Best ${spokenDuration(up.bestSec)}.` : '';
    cues.push({ kind: 'hillAhead', text: `Hill ahead. ${gain} metre climb over ${over} metres.${best}`, haptic: 'light' });
  }

  /** "Best on this hill" when a climb beats its previous best; quiet otherwise. */
  private climbDone(s: LiveSnapshot, cues: Cue[]): void {
    const c = s.route?.lastClimb;
    if (!c || c.index === this.lastClimbIndex) return;
    this.lastClimbIndex = c.index;
    if (!this.hills || !c.isBest || c.bestSec === null) return;
    const faster = Math.max(1, Math.round(c.bestSec - c.sec));
    cues.push({
      kind: 'climbBest',
      text: `Best on this hill. ${spokenDuration(c.sec)}, ${faster} second${faster === 1 ? '' : 's'} faster.`,
      haptic: 'success',
    });
  }
}

/** "250 metres", "1 kilometre", "1.25 kilometres". */
function spokenDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} metres`;
  const km = Math.round(m / 10) / 100; // 2 decimals
  return km === 1 ? '1 kilometre' : `${km} kilometres`;
}

/** "10 minutes 5 seconds", "1 hour 2 minutes 5 seconds". */
function spokenDuration(sec: number): string {
  const r = Math.max(0, Math.round(sec));
  const parts: [number, string][] = [
    [Math.floor(r / 3600), 'hour'],
    [Math.floor((r % 3600) / 60), 'minute'],
    [r % 60, 'second'],
  ];
  const words = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return words.length > 0 ? words.join(' ') : '0 seconds';
}

/**
 * Who won a race against a friend, by the race rule: a dead heat under DEAD_HEAT_SEC, otherwise the
 * margin in whole seconds, at least 1. "You beat Sam by 12 seconds." / "Sam won by 6 seconds."
 */
function verdict(marginSec: number, name: string): string {
  if (Math.abs(marginSec) < DEAD_HEAT_SEC) return `Dead heat with ${name}.`;
  const by = spokenDuration(Math.max(1, Math.round(Math.abs(marginSec))));
  return marginSec > 0 ? `You beat ${name} by ${by}.` : `${name} won by ${by}.`;
}

/** Capitalised, with a full stop. */
function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
