import { getUnsavedRecordingId, type SqlDb } from '@/data';

import { incomingGhostReceived } from './incoming-ghost';
import { startRequestReceived } from './start-link';

/**
 * The newest finished recording that never became a route: the app was ended on "Name Your Route". Sample
 * runs aside. Its summary screen offers to save it or delete it.
 */
export function findUnsavedRecording(db: SqlDb): Promise<string | null> {
  // one row from SQLite, not every run's summary, as this is asked at every launch
  return getUnsavedRecordingId(db);
}

/**
 * The screen to open at launch: a run interrupted by a crash or iOS termination (`recover` restores it),
 * else a recording still waiting for its name, unless a start link is about to start a run or a ghost file
 * is about to open (its summary would cover the import screen).
 */
export async function launchScreen(recover: () => Promise<boolean>, db: SqlDb): Promise<'/live' | `/summary/${string}` | null> {
  if (await recover()) return '/live';
  if (startRequestReceived() || incomingGhostReceived()) return null;
  const runId = await findUnsavedRecording(db);
  return runId ? `/summary/${runId}` : null;
}
