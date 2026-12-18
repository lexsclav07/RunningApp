import { ON_TARGET_BAND, formatFinish, spokenDelta, statusOf, type PrimaryComparison } from '@/core';
import type { Opponent } from '@/state/opponent';

/**
 * What the app calls the run you race: always your ghost, except when a target exists and the display shows
 * the run it was scaled from, which is the reference.
 */
export type RaceName = 'ghost' | 'reference';

export function raceName(kind: PrimaryComparison, hasTarget: boolean): RaceName {
  return kind === 'baseline' && hasTarget ? 'reference' : 'ghost';
}

/** As it reads in a sentence. */
export const SPOKEN_NAME: Record<RaceName, string> = { ghost: 'your ghost', reference: 'your reference run' };

/** Status words under the gap: "AHEAD OF GHOST", "BEHIND REFERENCE", "ON TARGET". */
export function statusLine(advantage: number, name: RaceName): string {
  const s = statusOf(advantage);
  if (s === 'onTarget') return 'ON TARGET';
  return `${s === 'ahead' ? 'AHEAD OF' : 'BEHIND'} ${name.toUpperCase()}`;
}

/** Status words just after a pass: "PASSED YOUR GHOST", "GHOST PASSED YOU". */
export function passLine(side: 'ahead' | 'behind', name: RaceName): string {
  return side === 'ahead' ? `PASSED YOUR ${name.toUpperCase()}` : `${name.toUpperCase()} PASSED YOU`;
}

/** VoiceOver phrase: "12 seconds ahead of your ghost", "on target with your ghost". */
export function spokenAdvantage(advantage: number, name: RaceName): string {
  const link = Math.abs(advantage) < ON_TARGET_BAND ? ' with' : advantage > 0 ? ' of' : '';
  return `${spokenDelta(advantage)}${link} ${SPOKEN_NAME[name]}`;
}

/** The raced run as it reads in a sentence: "your best run". */
export const RACED_RUN: Record<Opponent, string> = { reference: 'reference run', best: 'best run', latest: 'last run' };

/**
 * Which ghost it is: "Ghost · target 24:30", "Ghost · your 25:02 reference run" (or best run, last run), or
 * "Reference · 25:02" for the run a target was scaled from.
 */
export function ghostLabel({
  name,
  targetSec,
  referenceSec,
  opponent,
}: {
  name: RaceName;
  targetSec: number | null;
  referenceSec: number | null;
  opponent: Opponent;
}): string {
  const time = referenceSec === null ? null : formatFinish(referenceSec);
  if (name === 'reference') return time ? `Reference · ${time}` : 'Reference';
  if (targetSec !== null) return `Ghost · target ${formatFinish(targetSec)}`;
  return `Ghost · your ${time ? `${time} ` : ''}${RACED_RUN[opponent]}`;
}
