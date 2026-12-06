import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

/** Lets the runner choose a backup file (Files, iCloud Drive, AirDrop downloads). Its text, or null if cancelled. */
export async function pickBackupText(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true, multiple: false });
  if (result.canceled || result.assets.length === 0) return null;
  const file = new File(result.assets[0].uri);
  try {
    return await file.text();
  } finally {
    // the picker copied it into the cache; it's not needed once read
    if (file.exists) file.delete();
  }
}
