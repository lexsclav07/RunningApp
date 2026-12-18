import { useSyncExternalStore } from 'react';

/**
 * "Start a run" links for Shortcuts and the Action button:
 *   ghostpace://start                     your most recent route (or a new recording if there are none)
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

export type StartTarget = { mode: 'record'; title: string } | { mode: 'route'; routeId: string; title: string } | { error: string };

const normalise = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Which run a request starts, given the routes (most recently used first) and the Run tab's choice. */
export function resolveStartRequest(
  routes: readonly { id: string; name: string }[],
  req: StartRequest,
  selectedRouteId: string | null,
): StartTarget {
  if (req.mode === 'record') return { mode: 'record', title: 'New Route' };
  if (req.route) {
    const r = routes.find((x) => x.id === req.route) ?? routes.find((x) => normalise(x.name) === normalise(req.route!));
    return r ? { mode: 'route', routeId: r.id, title: r.name } : { error: `There’s no route called “${req.route}”. Check the name in your shortcut.` };
  }
  const r = routes.find((x) => x.id === selectedRouteId) ?? routes[0];
  if (r) return { mode: 'route', routeId: r.id, title: r.name };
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
