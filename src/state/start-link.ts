import { useSyncExternalStore } from 'react';

import type { RunMode } from './selection';

/**
 * "Start a run" links for Shortcuts and the Action button:
 *   ghostpace://start                     what the Run tab shows: its route (or your most recent one, or a new
 *                                         recording if there are none), against the friend's ghost chosen
 *                                         there, or Anywhere against the chosen ghost
 *   ghostpace://start?route=Riverside     the route with that name (or id)
 *   ghostpace://start?mode=record         record a new route
 * `src/app/+native-intent.tsx` catches the link and leaves it here; the Run tab starts the run.
 */
export interface StartRequest {
  route: string | null;
  mode: 'route' | 'record' | null;
  /** The link opened the app (rather than arriving while it was running). */
  initial: boolean;
}

function query(qs: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of qs.split('&')) {
    if (!part) continue;
    const [k, v = ''] = part.split('=');
    try {
      out.set(decodeURIComponent(k.replace(/\+/g, ' ')).toLowerCase(), decodeURIComponent(v.replace(/\+/g, ' ')));
    } catch {
      // malformed escapes: ignore the parameter
    }
  }
  return out;
}

/** The start request in a link or path, or null when it isn't a start link. */
export function parseStartLink(path: string, initial = false): StartRequest | null {
  const m = /^(?:ghostpace:\/\/\/?|\/)?start\/?(?:\?(.*))?$/i.exec(path.trim());
  if (!m) return null;
  const q = query(m[1] ?? '');
  const route = q.get('route')?.trim() || null;
  const mode = q.get('mode')?.toLowerCase();
  return { route, mode: mode === 'record' ? 'record' : mode === 'route' ? 'route' : null, initial };
}

/** The link that starts a run on `routeName`. */
export function startLinkFor(routeName: string): string {
  return `ghostpace://start?route=${encodeURIComponent(routeName.trim())}`;
}

export type StartTarget =
  | { mode: 'record'; title: string }
  | { mode: 'route'; routeId: string; title: string; friendGhostId?: string }
  | { mode: 'distance'; friendGhostId: string; title: string }
  | { error: string };

/** The Run tab's choice beside its route (getSelection), and the friends' ghosts here (listGhosts). */
export interface StartChoice {
  mode: RunMode;
  routeGhostId: string | null;
  anywhereGhostId: string | null;
  ghosts: readonly { ghostId: string; friendName: string; anywhere: object | null; placements: readonly { routeId: string }[] }[];
}

const normalise = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** "Anywhere vs Sam": what an Anywhere race is called on the run screen, the countdown and the Live Activity. */
export const anywhereTitle = (friendName: string) => `Anywhere vs ${friendName}`;

/**
 * Which run a request starts, given the routes (most recently used first) and the Run tab's choice: the
 * route it names, else the Run tab's (or the most recent). A link that names no mode starts what the Run
 * tab shows: Anywhere against the chosen ghost, or the friend's ghost chosen on that route. A chosen
 * ghost that has gone (deleted, no longer on the route, too short) leaves the run as it would be without it.
 */
export function resolveStartRequest(
  routes: readonly { id: string; name: string }[],
  req: StartRequest,
  selectedRouteId: string | null,
  choice?: StartChoice,
): StartTarget {
  if (req.mode === 'record') return { mode: 'record', title: 'New Route' };
  const ghost = (id: string | null) => (id === null ? undefined : choice?.ghosts.find((g) => g.ghostId === id));
  /** The friend's ghost chosen on the route on screen, while it's still there. */
  const onRoute = (r: { id: string; name: string }): StartTarget => {
    const g = r.id === selectedRouteId && choice?.mode === 'route' ? ghost(choice.routeGhostId) : undefined;
    return g?.placements.some((p) => p.routeId === r.id)
      ? { mode: 'route', routeId: r.id, title: r.name, friendGhostId: g.ghostId }
      : { mode: 'route', routeId: r.id, title: r.name };
  };
  if (req.route) {
    const r = routes.find((x) => x.id === req.route) ?? routes.find((x) => normalise(x.name) === normalise(req.route!));
    return r ? onRoute(r) : { error: `There’s no route called “${req.route}”. Check the name in your shortcut.` };
  }
  const anywhere = req.mode === null && choice?.mode === 'anywhere' ? ghost(choice.anywhereGhostId) : undefined;
  if (anywhere?.anywhere) return { mode: 'distance', friendGhostId: anywhere.ghostId, title: anywhereTitle(anywhere.friendName) };
  const r = routes.find((x) => x.id === selectedRouteId) ?? routes[0];
  if (r) return onRoute(r);
  return req.mode === 'route' ? { error: 'There are no saved routes yet. Record one first.' } : { mode: 'record', title: 'New Route' };
}

let pending: StartRequest | null = null;
let received = false;
const listeners = new Set<() => void>();

export function setStartRequest(req: StartRequest | null): void {
  pending = req;
  if (req) received = true;
  for (const l of listeners) l();
}

/** Whether a start link has arrived since the app launched (the Run tab may have taken it already). */
export function startRequestReceived(): boolean {
  return received;
}

/** The waiting request, cleared. */
export function takeStartRequest(): StartRequest | null {
  const req = pending;
  if (req) setStartRequest(null);
  return req;
}

export function useStartRequest(): StartRequest | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => pending,
  );
}
