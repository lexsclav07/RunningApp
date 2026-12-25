import { useSyncExternalStore } from 'react';

import { GHOST_EXTENSION } from '@/core';

/**
 * Ghost files opened from Mail, Messages, AirDrop or Files. iOS hands the app its own copy (in
 * Documents/Inbox or a tmp/…-Inbox folder) and a file URL, which `+native-intent.tsx` catches before
 * navigation and queues here; the import screen takes them one at a time. A queue, not one slot: a warm
 * start sends one event per file. The URL is never a route parameter, so no link can name a file to read.
 */

const GHOST_PATH = new RegExp(`\\.${GHOST_EXTENSION}$`, 'i');

/** The URL when it is a local file whose name (before any ? or #) ends in .ghostpace, any case; else null. */
export function parseGhostFileUrl(url: string): string | null {
  if (!/^file:\/\//i.test(url)) return null;
  const path = url.split(/[?#]/, 1)[0];
  return GHOST_PATH.test(path) ? url : null;
}

let queue: readonly string[] = [];
let received = false;
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};

/** Queues a ghost file to open; the same file twice is queued once. */
export function queueIncomingGhost(uri: string): void {
  received = true;
  if (queue.includes(uri)) return;
  queue = [...queue, uri];
  changed();
}

/** The next ghost file to open, taken off the queue; null when none is waiting. */
export function takeIncomingGhost(): string | null {
  const [next, ...rest] = queue;
  if (next === undefined) return null;
  queue = rest;
  changed();
  return next;
}

/** The ghost files waiting to be opened (for the Run tab, and for sweeping the inbox). */
export function useIncomingGhosts(): readonly string[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => queue,
  );
}

/** The ghost files waiting now, outside React. */
export function queuedGhosts(): readonly string[] {
  return queue;
}

/** Whether a ghost file arrived since the app started: then the launch doesn't reopen an unsaved recording. */
export function incomingGhostReceived(): boolean {
  return received;
}
