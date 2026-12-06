/**
 * A run that is about to start after a countdown. The Run tab sets it and opens the run screen, which
 * counts down and then calls `begin`, so "Go" turns into the live run without another screen change.
 * Module state: nothing to restore if the app is killed during a countdown.
 */
export interface PendingStart {
  /** Starts the run (GPS or simulated). Rejects with a message for the runner. */
  begin: () => Promise<void>;
  countdownSec: number;
  /** Shown above the countdown, e.g. the route name. */
  title: string;
}

let pending: PendingStart | null = null;

export function setPendingStart(p: PendingStart | null): void {
  pending = p;
}

/** The waiting start, without clearing it (safe to call during render). */
export function getPendingStart(): PendingStart | null {
  return pending;
}
