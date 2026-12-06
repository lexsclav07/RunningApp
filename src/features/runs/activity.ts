import { activitySummary, type ActivitySummary } from '@/core';
import type { RunRecord } from '@/data';

/** Weeks shown in the History chart. */
export const WEEKS = 8;

/**
 * Weekly totals from real GPS runs only. Simulated runs never count; sample runs are shown (and labelled)
 * only while there are no real runs, so the section can be previewed with sample data.
 */
export function weeklyActivity(runs: RunRecord[] | undefined, now: number): { summary: ActivitySummary; sample: boolean } | null {
  if (!runs) return null;
  const real = runs.filter((r) => !r.isSample && r.source === 'gps');
  const sample = real.length === 0;
  const counted = sample ? runs.filter((r) => r.isSample) : real;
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
