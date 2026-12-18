/** @jest-environment node */
/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

import { activitySummary, startOfWeek, type ActivityRun } from '../index';

/**
 * Runs `body` (JavaScript returning a JSON-able value; `m` is activity.ts) in a Node child process with
 * TZ = `tz`: Jest's sandboxed process.env can't change the time zone of this one.
 */
function inTimeZone(tz: string, body: string): unknown {
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', 'activity.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const src = `const m = {}; (function (exports) { ${outputText} })(m); process.stdout.write(JSON.stringify((() => { ${body} })()));`;
  return JSON.parse(execFileSync(process.execPath, ['-e', src], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));
}

/** Local time (month is 1-based here). */
const at = (y: number, m: number, d: number, h = 8) => new Date(y, m - 1, d, h).getTime();
const run = (t: number, km = 5, min = 25): ActivityRun => ({ startedAt: t, distance: km * 1000, runSec: min * 60 });

// Sunday 6 December 2026, evening
const NOW = at(2026, 12, 6, 19);

describe('startOfWeek', () => {
  it('is local midnight on Monday', () => {
    expect(startOfWeek(NOW)).toBe(at(2026, 11, 30, 0));
    expect(startOfWeek(at(2026, 11, 30, 0))).toBe(at(2026, 11, 30, 0));
    expect(startOfWeek(at(2026, 11, 29, 23))).toBe(at(2026, 11, 23, 0));
    expect(new Date(startOfWeek(at(2026, 3, 31))).getDay()).toBe(1); // across a DST change in many zones
  });

  it.each([
    // the clock goes from 00:00 to 01:00 on Sunday 6 September 2026 in Chile, Friday 24 April 2026 in Egypt
    { tz: 'America/Santiago', monday: [2026, 8, 31], day: 6 },
    { tz: 'Africa/Cairo', monday: [2026, 4, 20], day: 4 },
  ])('in $tz, a day without a midnight stays in its week, and the weeks and streak hold', ({ tz, monday, day }) => {
    // three runs a week for 10 weeks, the last week's including the day without a midnight; seen that day
    const out = inTimeZone(
      tz,
      `const [y, mo, d] = ${JSON.stringify(monday)};
      const at = (offset, h) => new Date(y, mo - 1, d + offset, h).getTime();
      const runs = [];
      for (let w = -9; w <= 0; w++) for (const o of [1, 3, ${day}]) runs.push({ startedAt: at(7 * w + o, 9), distance: 5000, runSec: 1500 });
      const s = m.activitySummary(runs, at(${day}, 19), 8);
      const keys = runs.map((r) => m.startOfWeek(r.startedAt));
      return {
        weeks: s.weeks.map((w) => w.runs),
        streak: s.streakWeeks,
        starts: s.weeks.map((w) => new Date(w.start).getDay() + ' ' + new Date(w.start).getHours()),
        sameKey: keys.every((k, i) => k === keys[i - (i % 3)]),
      };`,
    );
    expect(out).toEqual({ weeks: [3, 3, 3, 3, 3, 3, 3, 3], streak: 10, starts: Array(8).fill('1 0'), sameKey: true });
  });
});

describe('activitySummary', () => {
  it('totals this week and lists the last weeks oldest first, empty weeks included', () => {
    const s = activitySummary(
      [run(at(2026, 12, 1), 5, 26), run(at(2026, 12, 6), 8, 44), run(at(2026, 11, 24), 6, 30), run(at(2026, 11, 2), 4, 20)],
      NOW,
      8,
    );
    expect(s.thisWeek).toEqual({ start: at(2026, 11, 30, 0), runs: 2, distance: 13_000, runSec: 70 * 60 });
    expect(s.weeks).toHaveLength(8);
    expect(s.weeks.map((w) => w.runs)).toEqual([0, 0, 0, 1, 0, 0, 1, 2]);
    expect(s.weeks[0].start).toBe(at(2026, 10, 12, 0));
    for (let i = 1; i < 8; i++) expect(new Date(s.weeks[i].start).getDay()).toBe(1);
    expect(s.allTime).toEqual({ runs: 4, distance: 23_000, runSec: 120 * 60 });
  });

  it('counts the week streak, which survives a week without a run yet', () => {
    const weeks = [at(2026, 11, 10), at(2026, 11, 17), at(2026, 11, 24)].map((t) => run(t));
    expect(activitySummary(weeks, NOW).streakWeeks).toBe(3); // nothing this week yet
    expect(activitySummary([...weeks, run(at(2026, 12, 2))], NOW).streakWeeks).toBe(4);
    expect(activitySummary([run(at(2026, 11, 10)), run(at(2026, 11, 24))], NOW).streakWeeks).toBe(1); // a gap ends it
    expect(activitySummary([run(at(2026, 11, 10))], NOW).streakWeeks).toBe(0);
    expect(activitySummary([], NOW)).toMatchObject({ streakWeeks: 0, allTime: { runs: 0, distance: 0, runSec: 0 } });
  });

  it('ignores runs after this week and bad numbers', () => {
    const s = activitySummary([run(at(2026, 12, 8)), { startedAt: at(2026, 12, 2), distance: Number.NaN, runSec: -5 }], NOW);
    expect(s.thisWeek).toMatchObject({ runs: 1, distance: 0, runSec: 0 });
    expect(s.allTime.runs).toBe(1);
  });
});
