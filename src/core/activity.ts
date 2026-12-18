/** One completed run, as the activity summary needs it. */
export interface ActivityRun {
  startedAt: number; // epoch ms
  distance: number; // m
  runSec: number;
}

export interface WeekTotal {
  /** Local midnight at the start of the week (Monday), epoch ms. */
  start: number;
  runs: number;
  distance: number;
  runSec: number;
}

export interface ActivitySummary {
  thisWeek: WeekTotal;
  /** The last `weeks` weeks, oldest first, ending with this week (weeks without runs included). */
  weeks: WeekTotal[];
  /** Consecutive weeks with at least one run, up to this week; a week without a run yet doesn't end it. */
  streakWeeks: number;
  allTime: { runs: number; distance: number; runSec: number };
}

/**
 * Local midnight on the Monday of the week containing `t` (weeks run Monday–Sunday, as ISO 8601). Built
 * from the Monday's calendar date, so every day of a week gives the same key, also where a clock change
 * skips midnight on one of them (Chile, Egypt…): moving to midnight on that day first would land at 01:00.
 */
export function startOfWeek(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}

/** The Monday `n` weeks after (n < 0: before) the week starting at `weekStart`, by calendar (DST-safe). */
function addWeeks(weekStart: number, n: number): number {
  const d = new Date(weekStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n).getTime();
}

/**
 * Runs, distance and run time per calendar week (local time, Monday first), for the week containing
 * `now` and the `weeks − 1` before it, plus the week streak and all-time totals. Runs after the end of
 * this week are ignored; non-finite distances or times count as 0.
 */
export function activitySummary(runs: readonly ActivityRun[], now: number, weeks = 8): ActivitySummary {
  const thisStart = startOfWeek(now);
  const nextStart = addWeeks(thisStart, 1);
  const byWeek = new Map<number, WeekTotal>();
  const allTime = { runs: 0, distance: 0, runSec: 0 };
  for (const r of runs) {
    if (!Number.isFinite(r.startedAt) || r.startedAt >= nextStart) continue;
    const distance = Number.isFinite(r.distance) ? Math.max(0, r.distance) : 0;
    const runSec = Number.isFinite(r.runSec) ? Math.max(0, r.runSec) : 0;
    const start = startOfWeek(r.startedAt);
    const w = byWeek.get(start) ?? { start, runs: 0, distance: 0, runSec: 0 };
    w.runs += 1;
    w.distance += distance;
    w.runSec += runSec;
    byWeek.set(start, w);
    allTime.runs += 1;
    allTime.distance += distance;
    allTime.runSec += runSec;
  }
  const out: WeekTotal[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addWeeks(thisStart, -i);
    out.push(byWeek.get(start) ?? { start, runs: 0, distance: 0, runSec: 0 });
  }
  let streakWeeks = 0;
  let week = byWeek.has(thisStart) ? thisStart : addWeeks(thisStart, -1);
  while (byWeek.has(week)) {
    streakWeeks += 1;
    week = addWeeks(week, -1);
  }
  return { thisWeek: out[out.length - 1], weeks: out, streakWeeks, allTime };
}
