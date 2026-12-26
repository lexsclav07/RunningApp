import { SENDER_MAX, UNNAMED_SENDER, cleanName } from '@/core';

import { newId } from './ids';
import type { SqlDb } from './sql';
import type { FriendRecord } from './types';

interface FriendRow {
  id: string;
  name: string;
  sent_key: string;
  created_at: number;
}

const FRIEND_COLUMNS = 'id, name, sent_key, created_at';

const toFriend = (r: FriendRow): FriendRecord => ({ id: r.id, name: r.name, sentKey: r.sent_key, createdAt: r.created_at });

/** A sender's name as a friend's is kept: cleaned, at most SENDER_MAX characters, "Friend" when empty. */
const friendName = (name: string) => cleanName(name, SENDER_MAX) || UNNAMED_SENDER;

/**
 * Friends are recognised by the name they send: the cleaned sender name, lowercased. A later file with
 * the same sender joins the same friend, even after a rename (the name shown changes, this doesn't).
 */
export const sentKeyFor = (sender: string): string => friendName(sender).toLowerCase();

/** Every friend, by name. */
export async function listFriends(db: SqlDb): Promise<FriendRecord[]> {
  const rows = await db.getAllAsync<FriendRow>(`SELECT ${FRIEND_COLUMNS} FROM friends ORDER BY name COLLATE NOCASE, created_at, id`);
  return rows.map(toFriend);
}

export async function getFriend(db: SqlDb, id: string): Promise<FriendRecord | null> {
  const row = await db.getFirstAsync<FriendRow>(`SELECT ${FRIEND_COLUMNS} FROM friends WHERE id = ?`, [id]);
  return row ? toFriend(row) : null;
}

/** Renames a friend (cleaned, at most SENDER_MAX characters, "Friend" when empty). Their next file still joins them. */
export async function renameFriend(db: SqlDb, id: string, name: string): Promise<void> {
  await db.runAsync('UPDATE friends SET name = ? WHERE id = ?', [friendName(name), id]);
}

/**
 * The friend who sent a file with this sender name, made if new. Call it inside the caller's transaction
 * (the import's), so a second import of the same sender can't make a second friend.
 */
export async function friendForSender(db: SqlDb, sender: string, now = Date.now()): Promise<FriendRecord> {
  const sentKey = sentKeyFor(sender);
  const row = await db.getFirstAsync<FriendRow>(`SELECT ${FRIEND_COLUMNS} FROM friends WHERE sent_key = ?`, [sentKey]);
  if (row) return toFriend(row);
  const friend: FriendRecord = { id: newId(), name: friendName(sender), sentKey, createdAt: now };
  await insertFriendRecord(db, friend);
  return friend;
}

/**
 * Deletes a friend who has no ghost here and no race of yours against one, and says whether it did. A race
 * is any run whose config names the friend (config.friend), kept with its result after the ghost goes.
 */
export async function deleteFriendIfUnused(db: SqlDb, id: string): Promise<boolean> {
  const used = await db.getFirstAsync<{ used: number }>(
    "SELECT 1 AS used FROM runs WHERE friend_id = ? OR json_extract(config_json, '$.friend.friendId') = ? LIMIT 1",
    [id, id],
  );
  if (used) return false;
  await db.runAsync('DELETE FROM friends WHERE id = ?', [id]);
  return true;
}

/** Inserts a friend exactly as given (a restored backup), under the caller's transaction. Id and key must be new. */
export async function insertFriendRecord(db: SqlDb, f: FriendRecord): Promise<void> {
  await db.runAsync(`INSERT INTO friends (${FRIEND_COLUMNS}) VALUES (?, ?, ?, ?)`, [f.id, f.name, f.sentKey, f.createdAt]);
}
