import { beforeEach, describe, expect, it } from '@jest/globals';

import { getSelection, selectAnywhereGhost, selectRoute, selectRouteGhost, setOpponent, setRunMode } from '../selection';

beforeEach(() => {
  selectRoute(null);
  setRunMode('route');
  selectAnywhereGhost(null);
  setOpponent('reference');
});

describe('the Run tab’s selection', () => {
  it('holds the route, the mode, both friends’ ghosts and the opponent', () => {
    selectRoute('loop');
    setRunMode('anywhere');
    selectRouteGhost('sam-1');
    selectAnywhereGhost('alex-2');
    expect(getSelection()).toEqual({ routeId: 'loop', mode: 'anywhere', routeGhostId: 'sam-1', anywhereGhostId: 'alex-2', opponent: 'reference' });
  });

  it('a friend’s ghost on a route is cleared when the route changes, not when it is chosen again', () => {
    selectRoute('loop');
    selectRouteGhost('sam-1');
    selectRoute('loop');
    expect(getSelection().routeGhostId).toBe('sam-1');
    selectRoute('canal');
    expect(getSelection()).toMatchObject({ routeId: 'canal', routeGhostId: null });
  });

  it('choosing one of your own runs to race leaves the friend’s ghost; choosing the ghost keeps your choice', () => {
    selectRoute('loop');
    setOpponent('best');
    selectRouteGhost('sam-1');
    expect(getSelection()).toMatchObject({ opponent: 'best', routeGhostId: 'sam-1' });
    setOpponent('latest');
    expect(getSelection()).toMatchObject({ opponent: 'latest', routeGhostId: null });
  });

  it('the Anywhere ghost stays when the route changes', () => {
    selectAnywhereGhost('sam-1');
    selectRoute('canal');
    expect(getSelection().anywhereGhostId).toBe('sam-1');
  });
});
