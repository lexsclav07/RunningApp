import type { RouteRecord, RunRecord } from '@/data';
import { formatDay, formatTime } from '@/ui/dates';

import { effortShort } from './effort';

/**
 * "3 runs · Ghost 4–2 · 5 days ago": the parts that exist. Lines break between facts, never inside one:
 * the spaces don't break, and neither does a dash between two word joiners.
 */
export function facts(...parts: readonly (string | null | undefined)[]): string {
  return parts
    .filter((p): p is string => !!p)
    .map((p) => p.replace(/ /g, '\u00a0').replace(/–/g, '\u2060–\u2060'))
    .join('\u00a0· ');
}

/** "Sample", unless the route's name already says it. */
export function sampleTag(route: { name: string; isSample: boolean }): string | null {
  return route.isSample && !/^sample\b/i.test(route.name) ? 'Sample' : null;
}

/** Each run's time of day when another run in the list is on the same day, so that their rows can be told apart; else null. */
export function timesToTellApart(runs: readonly Pick<RunRecord, 'startedAt'>[]): (string | null)[] {
  const days = runs.map((r) => formatDay(r.startedAt));
  return runs.map((r, i) => (days.indexOf(days[i]) !== days.lastIndexOf(days[i]) ? formatTime(r.startedAt) : null));
}

/**
 * What a run's row says under its date: `time` (see timesToTellApart), what the run is to its route, the
 * friend it raced ("vs Sam"), and whether it was simulated or sample data. Only one line of about two facts
 * fits beside the time and the mark, so the effort shows where there's room; the run's own page has it all.
 */
export function runFacts(
  run: Pick<RunRecord, 'id' | 'isSample' | 'source' | 'effort'>,
  route: Pick<RouteRecord, 'name' | 'baselineRunId' | 'referenceRunId'>,
  time: string | null,
  friend: string | null = null,
): string {
  const labels = [
    time,
    run.id === route.baselineRunId ? 'Baseline' : null,
    run.id === route.referenceRunId ? 'Reference' : null,
    friend !== null ? `vs ${friend}` : null,
    run.isSample ? sampleTag({ name: route.name, isSample: true }) : run.source === 'simulated' ? 'Simulated' : null,
  ].filter(Boolean);
  return facts(...labels, labels.length < 2 ? effortShort(run.effort) : null);
}
