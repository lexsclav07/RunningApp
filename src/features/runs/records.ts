import { formatDistance, personalRecords, recordsSetBy, type PersonalRecords, type RecordRun } from '@/core';
import { isFriendRun, type RunRecord } from '@/data';

import { countedRuns } from './activity';

const NAMES: Record<number, string> = { 1000: '1 km', 5000: '5 km', 10000: '10 km', 21097.5: 'Half Marathon', 42195: 'Marathon' };

/** "5 km", "Half Marathon". */
export function recordName(distance: number): string {
  return NAMES[distance] ?? formatDistance(distance);
}

function toRecordRun(r: RunRecord): RecordRun {
  return { id: r.id, startedAt: r.startedAt, distance: r.distance ?? 0, efforts: r.summary?.bestEfforts ?? [] };
}

/** Personal records over the runs that count (see countedRuns); null when there are none. */
export function recordsFor(runs: readonly RunRecord[] | undefined): { records: PersonalRecords; sample: boolean } | null {
  if (!runs) return null;
  const { counted, sample } = countedRuns(runs);
  const records = personalRecords(counted.map(toRecordRun));
  return records.fastest.length > 0 || records.longest ? { records, sample } : null;
}

/**
 * The records `run` set when it was run, among runs of its own kind (real runs with real runs, sample runs
 * with sample runs). Simulated runs and friends' ghosts never set records: null.
 */
export function recordsSetByRun(run: RunRecord, all: readonly RunRecord[]): { distances: number[]; longest: boolean } | null {
  if (isFriendRun(run) || (run.source !== 'gps' && !run.isSample)) return null;
  const peers = all.filter((r) => !isFriendRun(r) && (run.isSample ? r.isSample : !r.isSample && r.source === 'gps'));
  return recordsSetBy(toRecordRun(run), peers.map(toRecordRun));
}
