import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { GHOST_MAX_BYTES, GHOST_MIME, GHOST_UTI } from '@/core';

/** Why a ghost file couldn't be read: it has gone (already opened), or it is too large or empty. */
export type ReadGhostError = 'gone' | 'tooLarge' | 'damaged';

/** A file URL's path, percent-decoded, without a query, a fragment or a leading /private (iOS's alias for /var and /tmp). */
function pathOf(uri: string): string | null {
  const m = /^file:\/\/(.*)$/i.exec(uri.split(/[?#]/, 1)[0]);
  if (!m) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return path.replace(/^\/private(?=\/)/, '');
}

const withSlash = (p: string) => (p.endsWith('/') ? p : `${p}/`);

/**
 * Whether a file is one iOS or the picker copied into the app's own folders: Documents/Inbox, a
 * tmp/…-Inbox folder (both where iOS puts files it opens in the app), or Caches (the picker's copies).
 * Only those are deleted once read; a file anywhere else (Files, iCloud Drive) is the runner's own.
 */
function isOwnCopy(uri: string): boolean {
  try {
    const path = pathOf(uri);
    const documents = pathOf(Paths.document.uri);
    const caches = pathOf(Paths.cache.uri);
    if (path === null || documents === null || caches === null) return false;
    if (path.split('/').some((part) => part === '..' || part === '.')) return false;
    const docs = withSlash(documents);
    const container = docs.replace(/Documents\/$/, '');
    if (container === docs) return false;
    if (path.startsWith(`${docs}Inbox/`)) return true;
    if (path.startsWith(withSlash(caches))) return true;
    const tmp = `${container}tmp/`;
    if (!path.startsWith(tmp)) return false;
    const [folder, ...rest] = path.slice(tmp.length).split('/');
    return rest.length > 0 && folder.endsWith('-Inbox') && folder.length > '-Inbox'.length;
  } catch {
    return false;
  }
}

function deleteOwnCopy(file: File, uri: string): void {
  try {
    // Documents is backed up to iCloud, so copies left there matter
    if (isOwnCopy(uri) && file.exists) file.delete();
  } catch {
    // a copy left behind is swept at the next launch
  }
}

/**
 * Reads a ghost file opened in the app or picked in it. Refuses a file that has gone ("This ghost was
 * already opened."), an empty one and one over GHOST_MAX_BYTES. Once the text is in memory, the file is
 * deleted if it is the app's own copy (isOwnCopy); a file elsewhere is left alone.
 */
export async function readGhostFile(uri: string): Promise<{ ok: true; text: string } | { ok: false; error: ReadGhostError }> {
  let file: File;
  try {
    file = new File(uri.split(/[?#]/, 1)[0]);
    if (!file.exists) return { ok: false, error: 'gone' };
  } catch {
    return { ok: false, error: 'gone' };
  }
  const size = file.size;
  if (size > GHOST_MAX_BYTES) {
    deleteOwnCopy(file, uri);
    return { ok: false, error: 'tooLarge' };
  }
  if (!(size > 0)) {
    deleteOwnCopy(file, uri);
    return { ok: false, error: 'damaged' };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: 'damaged' };
  }
  deleteOwnCopy(file, uri);
  return { ok: true, text };
}

/** At launch: deletes the files in Documents/Inbox that aren't waiting to be opened (`keep`, file URLs). */
export function sweepGhostInbox(keep: readonly string[]): void {
  try {
    const inbox = new Directory(Paths.document, 'Inbox');
    if (!inbox.exists) return;
    const kept = new Set(keep.map(pathOf));
    for (const entry of inbox.list()) {
      if (!(entry instanceof File) || kept.has(pathOf(entry.uri))) continue;
      try {
        entry.delete();
      } catch {
        // tried again at the next launch
      }
    }
  } catch {
    // nothing to sweep
  }
}

/**
 * Writes a ghost file to Caches/ghost-out (cleared first: only the latest send is kept, as an AirDrop may
 * still be sending after the sheet closes) and opens the share sheet. It resolves when the sheet closes,
 * whether or not anything was sent.
 */
export async function shareGhostFile(fileName: string, text: string, dialogTitle: string): Promise<void> {
  const folder = new Directory(Paths.cache, 'ghost-out');
  if (folder.exists) folder.delete();
  folder.create();
  const file = new File(folder, fileName);
  await file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType: GHOST_MIME, UTI: GHOST_UTI, dialogTitle });
}

/**
 * Settings › Import Ghost…: lets the runner pick a ghost file; its URL (a copy in Caches), or null if
 * cancelled. The picker is given the MIME type, never the UTI (it looks each string up as a MIME type).
 * In Expo Go the type isn't registered, so it asks for any file; the parser refuses what isn't a ghost.
 */
export async function pickGhostFile(): Promise<string | null> {
  const type = Constants.executionEnvironment === ExecutionEnvironment.StoreClient ? '*/*' : GHOST_MIME;
  const result = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false });
  if (result.canceled || result.assets.length === 0) return null;
  return result.assets[0].uri;
}
