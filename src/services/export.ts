import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { activeFixes, toGpx } from '@/core';
import { getRun, getRunEvents, isFriendRun, writeBackup, type RouteRecord, type SqlDb } from '@/data';

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'route';

async function writeAndShare(name: string, content: string, mimeType: string, UTI: string): Promise<void> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  await file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, UTI, dialogTitle: name });
}

/**
 * A route as GPX: its recorded track (with times) when available, else its geometry. A route made from a
 * friend's ghost gives its geometry only: the timed track is theirs, not yours to pass on.
 */
export async function routeGpx(db: SqlDb, route: RouteRecord): Promise<string> {
  const baseline = await getRun(db, route.baselineRunId);
  const fixes = baseline && !isFriendRun(baseline) ? activeFixes(await getRunEvents(db, baseline.id)) : [];
  const points =
    fixes.length > 1
      ? fixes.map((f) => ({ lat: f.lat, lon: f.lon, ele: f.alt, t: f.t }))
      : route.geometry.points.map((p) => ({ lat: p.lat, lon: p.lon, ele: p.ele }));
  return toGpx({ name: route.name, points });
}

/** Shares a route as GPX (routeGpx). */
export async function shareRouteGpx(db: SqlDb, route: RouteRecord): Promise<void> {
  await writeAndShare(`${safeName(route.name)}.gpx`, await routeGpx(db, route), 'application/gpx+xml', 'com.topografix.gpx');
}

/** Shares one run's GPS track as GPX. */
export async function shareRunGpx(db: SqlDb, runId: string, name: string): Promise<void> {
  const fixes = activeFixes(await getRunEvents(db, runId));
  await writeAndShare(
    `${safeName(name)}.gpx`,
    toGpx({ name, points: fixes.map((f) => ({ lat: f.lat, lon: f.lon, ele: f.alt, t: f.t })) }),
    'application/gpx+xml',
    'com.topografix.gpx',
  );
}

/** "ghost-pace-backup-2026-12-17.json": the day it was made, on this phone's calendar. */
export function backupFileName(exportedAt: number): string {
  const d = new Date(exportedAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `ghost-pace-backup-${stamp}.json`;
}

/** Text is written to the backup file in pieces of about this many characters. */
const BACKUP_WRITE_CHARS = 1 << 20;

/**
 * Shares a JSON backup of every route and run, with their raw GPS events. The file is written a piece at a
 * time (writeBackup), as one string of a long history would pass the JavaScript engine's longest string.
 */
export async function shareBackup(db: SqlDb): Promise<void> {
  const exportedAt = Date.now();
  const name = backupFileName(exportedAt);
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  let buffer = '';
  let written = false;
  const flush = async () => {
    // the first write makes the file, the others add to it
    await file.write(buffer, { append: written });
    written = true;
    buffer = '';
  };
  await writeBackup(
    db,
    async (text) => {
      buffer += text;
      if (buffer.length >= BACKUP_WRITE_CHARS) await flush();
    },
    exportedAt,
  );
  await flush();
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: name });
}
