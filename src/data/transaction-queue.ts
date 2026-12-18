/**
 * `withTransactionAsync` for one SQLite connection: transactions run one at a time, in the order they
 * were asked for. Each waits until the one before it has committed or rolled back, so a second writer (a
 * run starting while a backup restores) never BEGINs inside someone else's transaction.
 *
 * BEGIN runs before the try: when it fails there is nothing of ours to roll back, and a ROLLBACK would end
 * someone else's transaction. ROLLBACK runs only when `fn` or COMMIT fails.
 *
 * Never call it from inside `fn`: the inner transaction waits for the outer one, which waits for it.
 */
export function transactionQueue(execAsync: (sql: string) => Promise<void>): (fn: () => Promise<void>) => Promise<void> {
  let tail: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = tail.then(async () => {
      await execAsync('BEGIN');
      try {
        await fn();
        await execAsync('COMMIT');
      } catch (e) {
        // SQLite may have rolled back already (after some errors it does); keep the original error
        await execAsync('ROLLBACK').catch(() => undefined);
        throw e;
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };
}
