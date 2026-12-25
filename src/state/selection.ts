import { useSyncExternalStore } from 'react';

import type { Opponent } from './opponent';

/** Run on the selected route, record a new one, or race a friend's ghost by distance ("Anywhere"). */
export type RunMode = 'route' | 'record' | 'anywhere';

/**
 * The Run tab's choices, shared with the screens that open it (the route picker sheet, the import screen,
 * a ghost's page) and with start links: the route chosen, whether to run it, record a new one or race
 * Anywhere, which of your runs to race on the route, and which friend's ghost (on the route, or Anywhere).
 * The tab stays mounted, so a button elsewhere sets what it names before it opens the tab.
 */
let selectedRouteId: string | null = null;
let runMode: RunMode = 'route';
/** A friend's ghost to race on the selected route; null = race one of your own runs (`opponent`). */
let routeGhostId: string | null = null;
/** The friend's ghost to race Anywhere. */
let anywhereGhostId: string | null = null;
let opponent: Opponent = 'reference';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const changed = () => {
  for (const l of listeners) l();
};

/** Chooses the route. Another route's friend's ghost goes with the route it was chosen on. */
export function selectRoute(id: string | null): void {
  if (id !== selectedRouteId) routeGhostId = null;
  selectedRouteId = id;
  changed();
}

export function useSelectedRouteId(): string | null {
  return useSyncExternalStore(subscribe, () => selectedRouteId);
}

/** Not part of selectRoute: the Run tab also selects a route by itself, which mustn't change the mode. */
export function setRunMode(mode: RunMode): void {
  runMode = mode;
  changed();
}

export function useRunMode(): RunMode {
  return useSyncExternalStore(subscribe, () => runMode);
}

/** Races a friend's ghost (by its ghost id) on the selected route; null goes back to your own runs. */
export function selectRouteGhost(ghostId: string | null): void {
  routeGhostId = ghostId;
  changed();
}

export function useRouteGhostId(): string | null {
  return useSyncExternalStore(subscribe, () => routeGhostId);
}

/** The friend's ghost raced Anywhere. */
export function selectAnywhereGhost(ghostId: string | null): void {
  anywhereGhostId = ghostId;
  changed();
}

export function useAnywhereGhostId(): string | null {
  return useSyncExternalStore(subscribe, () => anywhereGhostId);
}

/** Which of your runs to race on the route. Choosing one leaves a friend's ghost chosen there. */
export function setOpponent(o: Opponent): void {
  opponent = o;
  routeGhostId = null;
  changed();
}

export function useOpponent(): Opponent {
  return useSyncExternalStore(subscribe, () => opponent);
}

/** Everything chosen, for code outside React (start links). */
export function getSelection(): {
  routeId: string | null;
  mode: RunMode;
  routeGhostId: string | null;
  anywhereGhostId: string | null;
  opponent: Opponent;
} {
  return { routeId: selectedRouteId, mode: runMode, routeGhostId, anywhereGhostId, opponent };
}
