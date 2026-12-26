import { formatDistance, formatFinish, possessive } from '@/core';
import type { ImportError } from '@/state/ghost-import';

/**
 * The words of the import screen and the ghost page (spec §4, §11, §12). A friend's name is always the
 * one shown now (renamed or as sent), and always "Sam’s".
 */

/** What a ghost file reveals, word for word (spec §12): on the send screen. */
export const PRIVACY_NOTE =
  'This file includes where you ran: your GPS track with its times, and the route. Anyone you send it to can see where and when you ran, including where you started and finished. It holds nothing else: no notes, effort or other runs. A file you’ve sent can’t be taken back.';

export const CANT_OPEN = 'Can’t Open This Ghost';
export const FINISH_FIRST = 'Finish your run first.';

/** Why a ghost file can't be opened. `distance` (m) is how far a too-short run goes. */
export function importErrorText(error: ImportError, distance?: number): string {
  switch (error) {
    case 'notGhost':
      return 'This file isn’t a Ghost Pace ghost.';
    case 'newer':
      return 'This ghost comes from a newer version of Ghost Pace. Update the app, then try again.';
    case 'damaged':
      return 'This ghost is damaged and can’t be opened.';
    case 'tooLarge':
      return 'This ghost is too large to open.';
    case 'gone':
      return 'This ghost was already opened.';
    case 'tooShort':
      return `This ghost is too short to race.${distance !== undefined ? ` It covers ${formatDistance(distance)}.` : ''}`;
  }
}

/** "Riverside Loop", "Riverside Loop and High Street", "A, B and C". */
function list(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * What racing this ghost means, under the race buttons: point by point on the routes of yours it fits;
 * else on Sam's route once added, or by distance anywhere. Empty when there is nothing to race.
 */
export function importExplanation(name: string, o: { fits: readonly string[]; canAddRoute: boolean; anywhere: number | null }): string {
  const sams = possessive(name);
  if (o.fits.length > 0) {
    return `${sams} run follows your ${list(o.fits)} from start to finish, so you race it point by point, hills and all. It’s always labelled with ${sams} name and never counts as your run.`;
  }
  if (o.canAddRoute) {
    return `${sams} run doesn’t match any of your routes. Add ${sams} route to race it there${o.anywhere !== null ? ', or race it anywhere by distance' : ''}.`;
  }
  if (o.anywhere !== null) return `Race ${sams} time at each distance on any streets. The race ends at ${formatDistance(o.anywhere)}.`;
  return '';
}

/** "Measured on your route. Sam’s own time was 24:04." */
export const timeNoteText = (name: string, ownSec: number) => `Measured on your route. ${possessive(name)} own time was ${formatFinish(ownSec)}.`;

/** "Race Anywhere · 5.14 km" */
export const raceAnywhereTitle = (distance: number) => `Race Anywhere · ${formatDistance(distance)}`;
