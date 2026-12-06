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

  it('the app hands a start link to the Run tab and leaves other links alone', () => {
    setStartRequest(null);
    expect(redirectSystemPath({ path: 'ghostpace://start?route=Hill', initial: true })).toBe('/');
    expect(takeStartRequest()).toEqual({ route: 'Hill', mode: null, initial: true });
    expect(takeStartRequest()).toBeNull();
    expect(redirectSystemPath({ path: '/history', initial: false })).toBe('/history');
    expect(takeStartRequest()).toBeNull();
  });
});
