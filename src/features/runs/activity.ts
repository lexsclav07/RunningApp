import { activitySummary, type ActivitySummary } from '@/core';
import { isFriendRun, type RunRecord } from '@/data';

/** Weeks shown in the History chart. */
export const WEEKS = 8;

/**
 * The runs totals and records count: real GPS runs, or the sample runs while there are no real ones; never
 * a friend's ghost. Each run counts once: a duplicated route's copies keep their start time, and no two
 * runs can start together.
 */
export function countedRuns(runs: readonly RunRecord[]): { counted: RunRecord[]; sample: boolean } {
  const real = runs.filter((r) => !r.isSample && r.source === 'gps');
  const sample = real.length === 0;
  const starts = new Set<number>();
  const counted = (sample ? runs.filter((r) => r.isSample && !isFriendRun(r)) : real).filter((r) => {
    if (starts.has(r.startedAt)) return false;
    starts.add(r.startedAt);
    return true;
  });
  return { counted, sample };
}

/**
 * Weekly totals from real GPS runs only. Simulated runs never count; sample runs are shown (and labelled)
 * only while there are no real runs, so the section can be previewed with sample data.
 */
export function weeklyActivity(runs: RunRecord[] | undefined, now: number): { summary: ActivitySummary; sample: boolean } | null {
  if (!runs) return null;
  const { counted, sample } = countedRuns(runs);
  if (counted.length === 0) return null;
  const input = counted.map((r) => ({ startedAt: r.startedAt, distance: r.distance ?? 0, runSec: r.summary?.runSec ?? 0 }));
  return { summary: activitySummary(input, now, WEEKS), sample };
}

/** The streak line under the weekly chart. */
export function streakText(a: ActivitySummary): string {
  const ranThisWeek = a.thisWeek.runs > 0;
  if (a.streakWeeks === 0) return 'Run once a week to start a streak.';
  const streak = `${a.streakWeeks}-week streak`;
  return ranThisWeek ? `${streak}. Every week has a run.` : `${streak}. One run this week keeps it going.`;
}
