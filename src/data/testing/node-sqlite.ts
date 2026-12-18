/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';

import { migrate } from '../schema';
import type { SqlDb, SqlParam } from '../sql';
import { transactionQueue } from '../transaction-queue';

/** Lets other work run between calls, as expo-sqlite's round trips to native code do. */
const hop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * SqlDb over Node's built-in SQLite, for tests (same SQL, same migrations as the app). Like the app's
 * database, every call yields before it runs and transactions go through the same queue, so tests see
 * concurrent writers interleave as they would on a phone. (Its calls wait on setImmediate: don't use it
 * under fake timers that replace setImmediate.)
 */
export async function openNodeDb(path: string): Promise<SqlDb> {
  const raw = new DatabaseSync(path);
  const execAsync = async (sql: string) => {
    await hop();
    raw.exec(sql);
  };
  const db: SqlDb = {
    execAsync,
    async runAsync(sql, params: SqlParam[] = []) {
      await hop();
      const r = raw.prepare(sql).run(...params);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getAllAsync<T>(sql: string, params: SqlParam[] = []) {
      await hop();
      return raw.prepare(sql).all(...params) as T[];
    },
    async getFirstAsync<T>(sql: string, params: SqlParam[] = []) {
      await hop();
      return (raw.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    withTransactionAsync: transactionQueue(execAsync),
    async closeAsync() {
      raw.close();
    },
  };
  await migrate(db);
  return db;
}
