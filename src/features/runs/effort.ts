import { EFFORT_MAX } from '@/data';

export type EffortBand = 'easy' | 'moderate' | 'hard' | 'allOut';

/** Apple's Workout Effort bands: 1–3 easy, 4–6 moderate, 7–8 hard, 9–10 all out. */
export function effortBand(effort: number): EffortBand {
  if (effort <= 3) return 'easy';
  if (effort <= 6) return 'moderate';
  if (effort <= 8) return 'hard';
  return 'allOut';
}

const LABEL: Record<EffortBand, string> = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard', allOut: 'All Out' };

/** "7 · Hard"; "Not Rated" for null. */
export function effortText(effort: number | null): string {
  return effort === null ? 'Not Rated' : `${effort} · ${LABEL[effortBand(effort)]}`;
}

/** "Effort 7" for compact lists; null when not rated. */
export function effortShort(effort: number | null): string | null {
  return effort === null ? null : `Effort ${effort}`;
}

export const EFFORT_LEVELS = Array.from({ length: EFFORT_MAX }, (_, i) => i + 1);
