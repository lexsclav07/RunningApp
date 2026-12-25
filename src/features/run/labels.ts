import {
  DEAD_HEAT_SEC,
  ON_TARGET_BAND,
  formatDistance,
  formatFinish,
  possessive,
  spokenDelta,
  statusOf,
  type PrimaryComparison,
  type RaceResult,
} from '@/core';
import type { Opponent } from '@/state/opponent';

/**
 * What the app calls the run you race: your ghost, except when a target exists and the display shows the
 * run it was scaled from, which is the reference; or a friend's ghost, by the friend's name.
 */
export type RaceName = 'ghost' | 'reference' | { friend: string };

export function raceName(kind: PrimaryComparison, hasTarget: boolean): RaceName {
  return kind === 'baseline' && hasTarget ? 'reference' : 'ghost';
}

const OWN_SPOKEN = { ghost: 'your ghost', reference: 'your reference run' } as const;

/** As it reads in a sentence: "your ghost", "your reference run", "Sam". */
export function spokenName(name: RaceName): string {
  return typeof name === 'string' ? OWN_SPOKEN[name] : name.friend;
}

/** In the capitals of the status words: "GHOST", "REFERENCE", "SAM". */
const shout = (name: RaceName) => (typeof name === 'string' ? name : name.friend).toUpperCase();

/** Status words under the gap: "AHEAD OF GHOST", "BEHIND REFERENCE", "AHEAD OF SAM", "ON TARGET". */
export function statusLine(advantage: number, name: RaceName): string {
  const s = statusOf(advantage);
  if (s === 'onTarget') return 'ON TARGET';
  return `${s === 'ahead' ? 'AHEAD OF' : 'BEHIND'} ${shout(name)}`;
}

/** Status words just after a pass: "PASSED YOUR GHOST", "GHOST PASSED YOU"; with a friend "YOU PASSED SAM", "SAM PASSED YOU". */
export function passLine(side: 'ahead' | 'behind', name: RaceName): string {
  if (typeof name !== 'string') return side === 'ahead' ? `YOU PASSED ${shout(name)}` : `${shout(name)} PASSED YOU`;
  return side === 'ahead' ? `PASSED YOUR ${shout(name)}` : `${shout(name)} PASSED YOU`;
}

/** VoiceOver phrase: "12 seconds ahead of your ghost", "8 seconds behind Sam", "on target with your ghost". */
export function spokenAdvantage(advantage: number, name: RaceName): string {
  const link = Math.abs(advantage) < ON_TARGET_BAND ? ' with' : advantage > 0 ? ' of' : '';
  return `${spokenDelta(advantage)}${link} ${spokenName(name)}`;
}

/** Who won by a final gap of `marginSec` (positive = you), by the race rule: under half a second is a dead heat. */
export function raceOutcome(marginSec: number): RaceResult['outcome'] {
  return Math.abs(marginSec) < DEAD_HEAT_SEC ? 'tie' : marginSec > 0 ? 'won' : 'lost';
}

/** The words once a race by distance is over: "YOU BEAT SAM", "SAM WON", "DEAD HEAT". */
export function resultLine(marginSec: number, name: RaceName): string {
  const outcome = raceOutcome(marginSec);
  if (outcome === 'tie') return 'DEAD HEAT';
  if (typeof name === 'string') return outcome === 'won' ? 'YOU BEAT YOUR GHOST' : 'YOUR GHOST WON';
  return outcome === 'won' ? `YOU BEAT ${shout(name)}` : `${shout(name)} WON`;
}

/** The result as VoiceOver reads it: "You beat Sam", "Sam won", "Dead heat". */
export function spokenResult(marginSec: number, name: RaceName): string {
  const outcome = raceOutcome(marginSec);
  if (outcome === 'tie') return 'Dead heat';
  const who = typeof name === 'string' ? 'your ghost' : name.friend;
  return outcome === 'won' ? `You beat ${who}` : `${who.charAt(0).toUpperCase()}${who.slice(1)} won`;
}

/** The raced run as it reads in a sentence: "your best run". */
export const RACED_RUN: Record<Opponent, string> = { reference: 'reference run', best: 'best run', latest: 'last run' };

/**
 * Which ghost it is: "Ghost · target 24:30", "Ghost · your 25:02 reference run" (or best run, last run), or
 * "Reference · 25:02" for the run a target was scaled from. A friend's: "Sam’s ghost · 23:58", Anywhere
 * "Sam’s ghost · 23:58 for 5.14 km" (`distance`), and "Sam’s ghost · Simulated · 23:58" for a simulated one.
 */
export function ghostLabel({
  name,
  targetSec,
  referenceSec,
  opponent,
  distance,
  simulated,
}: {
  name: RaceName;
  targetSec: number | null;
  referenceSec: number | null;
  opponent: Opponent;
  /** A friend's ghost raced Anywhere: the distance the race ends at (m). */
  distance?: number | null;
  /** A friend's ghost made with simulated GPS. */
  simulated?: boolean;
}): string {
  const time = referenceSec === null ? null : formatFinish(referenceSec);
  if (typeof name !== 'string') {
    const at = time === null ? null : distance != null ? `${time} for ${formatDistance(distance)}` : time;
    return [`${possessive(name.friend)} ghost`, simulated ? 'Simulated' : null, at].filter(Boolean).join(' · ');
  }
  if (name === 'reference') return time ? `Reference · ${time}` : 'Reference';
  if (targetSec !== null) return `Ghost · target ${formatFinish(targetSec)}`;
  return `Ghost · your ${time ? `${time} ` : ''}${RACED_RUN[opponent]}`;
}
