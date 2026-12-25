import { describe, expect, it } from '@jest/globals';

import { parseStartLink, resolveStartRequest, setStartRequest, startLinkFor, takeStartRequest } from '../start-link';
import { redirectSystemPath } from '../../app/+native-intent';

describe('start links', () => {
  it('parses the forms Shortcuts may send', () => {
    expect(parseStartLink('ghostpace://start')).toEqual({ route: null, mode: null, initial: false });
    expect(parseStartLink('ghostpace:///start?route=Riverside%20Loop', true)).toEqual({ route: 'Riverside Loop', mode: null, initial: true });
    expect(parseStartLink('/start?route=Hill+loop')).toMatchObject({ route: 'Hill loop' });
    expect(parseStartLink('start/?MODE=Record')).toMatchObject({ mode: 'record' });
    expect(parseStartLink('ghostpace://start?route=%E0%A4')).toMatchObject({ route: null }); // bad escape ignored
    expect(parseStartLink('ghostpace://history')).toBeNull();
    expect(parseStartLink('/routes/abc')).toBeNull();
    expect(parseStartLink('/starting')).toBeNull();
  });

  it('round-trips a route name through the link', () => {
    const link = startLinkFor(' Ridge & River ');
    expect(link).toBe('ghostpace://start?route=Ridge%20%26%20River');
    expect(parseStartLink(link)?.route).toBe('Ridge & River');
  });

  it('picks the route by id or name, else the Run tab’s choice, else the most recent', () => {
    const routes = [
      { id: 'a', name: 'Riverside Loop' },
      { id: 'b', name: 'Hill Repeats' },
    ];
    const req = (o: Partial<{ route: string | null; mode: 'route' | 'record' | null }>) => ({ route: null, mode: null, initial: false, ...o });
    expect(resolveStartRequest(routes, req({ route: '  riverside   loop ' }), null)).toEqual({ mode: 'route', routeId: 'a', title: 'Riverside Loop' });
    expect(resolveStartRequest(routes, req({ route: 'b' }), null)).toMatchObject({ routeId: 'b' });
    expect(resolveStartRequest(routes, req({ route: 'Seafront' }), null)).toEqual({ error: expect.stringContaining('“Seafront”') });
    expect(resolveStartRequest(routes, req({}), 'b')).toMatchObject({ routeId: 'b' });
    expect(resolveStartRequest(routes, req({}), null)).toMatchObject({ routeId: 'a' });
    expect(resolveStartRequest(routes, req({ mode: 'record' }), 'b')).toEqual({ mode: 'record', title: 'New Route' });
    expect(resolveStartRequest([], req({}), null)).toEqual({ mode: 'record', title: 'New Route' });
    expect(resolveStartRequest([], req({ mode: 'route' }), null)).toEqual({ error: expect.stringContaining('no saved routes') });
  });

  describe('a link starts what the Run tab shows, friends’ ghosts included', () => {
    const routes = [
      { id: 'a', name: 'Riverside Loop' },
      { id: 'b', name: 'Hill Repeats' },
    ];
    const req = (o: Partial<{ route: string | null; mode: 'route' | 'record' | null }> = {}) => ({ route: null, mode: null, initial: false, ...o });
    const sam = { ghostId: 'sam-1', friendName: 'Sam', anywhere: { distance: 5140, finishSec: 1438 }, placements: [{ routeId: 'b' }] };
    const onSam = { mode: 'route' as const, routeGhostId: 'sam-1', anywhereGhostId: null, ghosts: [sam] };
    const anywhere = { mode: 'anywhere' as const, routeGhostId: null, anywhereGhostId: 'sam-1', ghosts: [sam] };

    it('with the Run tab on Sam’s ghost, a link starts the race against Sam', () => {
      expect(resolveStartRequest(routes, req(), 'b', onSam)).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats', friendGhostId: 'sam-1' });
      // naming the route on screen is the same; naming another races your own ghost there
      expect(resolveStartRequest(routes, req({ route: 'Hill Repeats' }), 'b', onSam)).toMatchObject({ friendGhostId: 'sam-1' });
      expect(resolveStartRequest(routes, req({ route: 'a' }), 'b', onSam)).toEqual({ mode: 'route', routeId: 'a', title: 'Riverside Loop' });
      expect(resolveStartRequest(routes, req({ mode: 'record' }), 'b', onSam)).toEqual({ mode: 'record', title: 'New Route' });
    });

    it('with Anywhere selected, it starts Anywhere', () => {
      expect(resolveStartRequest(routes, req(), 'b', anywhere)).toEqual({ mode: 'distance', friendGhostId: 'sam-1', title: 'Anywhere vs Sam' });
      expect(resolveStartRequest([], req(), null, anywhere)).toMatchObject({ mode: 'distance' });
      // a link that asks for a route or a recording still gets one
      expect(resolveStartRequest(routes, req({ mode: 'route' }), 'b', anywhere)).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats' });
      expect(resolveStartRequest(routes, req({ route: 'a' }), 'b', anywhere)).toEqual({ mode: 'route', routeId: 'a', title: 'Riverside Loop' });
      expect(resolveStartRequest(routes, req({ mode: 'record' }), 'b', anywhere)).toEqual({ mode: 'record', title: 'New Route' });
    });

    it('if the chosen ghost has gone, it falls back to today’s behaviour', () => {
      const gone = { ghosts: [] };
      expect(resolveStartRequest(routes, req(), 'b', { ...onSam, ...gone })).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats' });
      expect(resolveStartRequest(routes, req(), 'b', { ...anywhere, ...gone })).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats' });
      expect(resolveStartRequest([], req(), null, { ...anywhere, ...gone })).toEqual({ mode: 'record', title: 'New Route' });
      // no longer on that route, or too short to race anywhere
      const moved = { ghosts: [{ ...sam, placements: [{ routeId: 'a' }] }] };
      expect(resolveStartRequest(routes, req(), 'b', { ...onSam, ...moved })).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats' });
      const short = { ghosts: [{ ...sam, anywhere: null }] };
      expect(resolveStartRequest(routes, req(), 'b', { ...anywhere, ...short })).toEqual({ mode: 'route', routeId: 'b', title: 'Hill Repeats' });
      // the ghost on screen belongs to the route on screen: once that route has gone, so has the choice
      expect(resolveStartRequest([routes[0]], req(), 'b', onSam)).toEqual({ mode: 'route', routeId: 'a', title: 'Riverside Loop' });
    });
  });

  it('the app hands a start link to the Run tab and leaves other links alone', () => {
    setStartRequest(null);
    expect(redirectSystemPath({ path: 'ghostpace://start?route=Hill', initial: true })).toBe('/');
    expect(takeStartRequest()).toEqual({ route: 'Hill', mode: null, initial: true });
    expect(takeStartRequest()).toBeNull();
    expect(redirectSystemPath({ path: '/history', initial: false })).toBe('/history');
    expect(takeStartRequest()).toBeNull();
  });
});
