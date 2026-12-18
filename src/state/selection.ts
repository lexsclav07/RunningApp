import { useSyncExternalStore } from 'react';

/** Run on the selected route, or record a new one. */
export type RunMode = 'route' | 'record';

/**
 * The Run tab's choices, shared with the screens that open it: the route chosen (also by the route picker
 * sheet), and whether to run it or record a new route. The tab stays mounted, so a button elsewhere sets
 * what it names before it opens the tab.
 */
let selectedRouteId: string | null = null;
let runMode: RunMode = 'route';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const changed = () => {
  for (const l of listeners) l();
};

export function selectRoute(id: string | null): void {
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
