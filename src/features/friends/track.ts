import { activeFixes, buildRouteGeometry, type RoutePoint, type SessionEvent } from '@/core';

/**
 * A friend's run as a line to draw (their track, not a route of yours): the fixes they ran, filtered
 * and resampled as a recording is. Empty when there is nothing to draw.
 */
export function trackPoints(events: readonly SessionEvent[]): RoutePoint[] {
  try {
    return buildRouteGeometry(activeFixes(events)).points;
  } catch {
    return [];
  }
}
