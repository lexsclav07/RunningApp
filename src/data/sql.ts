export type SqlParam = string | number | null;

/**
 * The subset of expo-sqlite's async database API the app uses, over one connection: the app adapts
 * expo-sqlite in ./expo-db, tests use the node:sqlite adapter in ./testing/node-sqlite.
 */
export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlParam[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getAllAsync<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
  /**
   * Runs `fn` in a transaction (all or nothing). Transactions run one at a time, in the order they were
   * asked for: one asked for while another is open waits for it to end (see transactionQueue).
   * Never nest them: a transaction asked for inside `fn` waits for `fn`, so neither ever ends. A single
   * statement outside any transaction doesn't wait: it joins whichever transaction is open.
   */
  withTransactionAsync(fn: () => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}
