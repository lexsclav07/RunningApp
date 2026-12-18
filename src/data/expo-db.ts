import * as SQLite from 'expo-sqlite';

import { migrate } from './schema';
import type { SqlDb } from './sql';
import { transactionQueue } from './transaction-queue';

const DB_NAME = 'ghostpace.db';

let opening: Promise<SqlDb> | null = null;

/**
 * SqlDb over an expo-sqlite database. Transactions don't use expo-sqlite's withTransactionAsync: on its
 * one connection a second caller's BEGIN would land inside the open transaction, fail, and its ROLLBACK
 * would end that transaction. They go through one queue instead (see transactionQueue).
 */
export function adaptExpoDb(db: SQLite.SQLiteDatabase): SqlDb {
  const execAsync = (sql: string) => db.execAsync(sql);
  return {
    execAsync,
    runAsync: async (sql, params = []) => {
      const r = await db.runAsync(sql, params);
      return { lastInsertRowId: r.lastInsertRowId, changes: r.changes };
    },
    getAllAsync: <T,>(sql: string, params: (string | number | null)[] = []) => db.getAllAsync<T>(sql, params),
    getFirstAsync: <T,>(sql: string, params: (string | number | null)[] = []) => db.getFirstAsync<T>(sql, params),
    withTransactionAsync: transactionQueue(execAsync),
    closeAsync: () => db.closeAsync(),
  };
}

/** The app's database (opened once, WAL mode, migrated). */
export function openAppDb(): Promise<SqlDb> {
  if (!opening) {
    opening = (async () => {
      const db = adaptExpoDb(await SQLite.openDatabaseAsync(DB_NAME));
      await db.execAsync('PRAGMA journal_mode = WAL');
      await migrate(db);
      return db;
    })();
  }
  return opening;
}
