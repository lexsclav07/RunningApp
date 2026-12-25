/**
 * Names that come from other people (a ghost file's sender and route name) or that are shown in tight
 * places (the Live Activity, a table header).
 */

/** Longest sender name kept, in code points (after cleaning). */
export const SENDER_MAX = 20;
/** Longest route name kept from a ghost file, in code points (after cleaning). */
export const ROUTE_NAME_MAX = 60;

/** Whitespace control characters, which become spaces rather than vanish (so "Alex\tSmith" keeps its gap). */
const CONTROL_SPACES = /[\t\n\v\f\r\u0085]/g;
/**
 * C0 and C1 controls (with DEL), zero-width characters and marks (U+200B–U+200F), bidi embeddings and
 * overrides (U+202A–U+202E), bidi isolates (U+2066–U+2069) and the BOM. A bidi control in a large heading
 * can reverse the text around it.
 */
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿]/g;

/**
 * A name made safe to show: normalised to NFC, with control, zero-width and bidi characters removed,
 * whitespace collapsed and trimmed, and cut to `max` code points (never splitting a surrogate pair).
 * May be empty: the caller chooses the fallback ("Friend", "Untitled route").
 */
export function cleanName(s: string, max: number): string {
  const clean = s.normalize('NFC').replace(CONTROL_SPACES, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  const points = Array.from(clean);
  return points.length <= max ? clean : points.slice(0, max).join('').trim();
}

/** "Sam’s", "James’s": always ’s, with the typographic apostrophe the app uses. */
export function possessive(name: string): string {
  return `${name}’s`;
}

/** The first word when it fits in `max` code points, else that word cut to `max` with "…" as its last. */
export function shortName(name: string, max: number): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  const points = Array.from(first);
  return points.length <= max ? first : `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}
