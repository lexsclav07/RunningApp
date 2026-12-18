import * as DocumentPicker from 'expo-document-picker';
import { File, FileMode } from 'expo-file-system';

import { BackupReader, parseBackup, type BackupV1 } from '@/data';

/** Bytes read from the backup file at a time. */
const READ_BYTES = 1 << 20;

/**
 * Lets the runner choose a backup file (Files, iCloud Drive, AirDrop downloads) and reads it, checking its
 * shape. Null if cancelled; throws BackupError, with a message for the runner, for a file it can't restore.
 * The file is read a piece at a time (BackupReader), as one string of a long history would pass the
 * JavaScript engine's longest string.
 */
export async function pickBackup(): Promise<BackupV1 | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true, multiple: false });
  if (result.canceled || result.assets.length === 0) return null;
  const file = new File(result.assets[0].uri);
  try {
    // without a text decoder (not expected on iOS), the file is read whole as before
    if (typeof TextDecoder === 'undefined') return parseBackup(await file.text());
    const reader = new BackupReader();
    const decoder = new TextDecoder();
    const handle = file.open(FileMode.ReadOnly);
    try {
      for (;;) {
        const bytes = await handle.readBytes(READ_BYTES);
        if (bytes.length === 0) break;
        // a character split between two pieces is kept for the next one
        reader.push(decoder.decode(bytes, { stream: true }));
      }
      reader.push(decoder.decode());
    } finally {
      handle.close();
    }
    return reader.end();
  } finally {
    // the picker copied it into the cache; it's not needed once read
    if (file.exists) file.delete();
  }
}
