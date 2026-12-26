import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';

import RunSetup from '@/app/(tabs)/(run)/index';
import { startSimulatedRun } from '@/dev/sample-data';
import { ensureRunPermissions } from '@/features/run/permissions';
import { haversine, type RunSummary } from '@/core';
import type { GhostItem, RouteListItem, RouteRecord, RunRecord } from '@/data';
import { runController } from '@/state/controller-instance';
import { queueIncomingGhost, takeIncomingGhost } from '@/state/incoming-ghost';
import { getSelection, selectAnywhereGhost, selectRoute, selectRouteGhost, setOpponent, setRunMode } from '@/state/selection';

let mockSettings: Record<string, unknown> = {};
const mockSaveSettings = jest.fn(async (_patch: object) => undefined);
const mockDb: { routes?: RouteListItem[]; error: Error | null; route?: RouteRecord; runs: RunRecord[]; ghosts: GhostItem[] } = {
  error: null,
  runs: [],
  ghosts: [],
};
jest.mock('@/state/data-store', () => ({
  useRoutes: () => ({ data: mockDb.routes, error: mockDb.error }),
  useRoute: (id?: string) => ({ data: id !== undefined && id === mockDb.route?.id ? mockDb.route : undefined }),
  // as listRuns: friends' ghosts are left out of your runs
  useRuns: () => ({ data: mockDb.runs.filter((r) => r.source !== 'friend') }),
  useRunRecord: (id?: string) => ({ data: mockDb.runs.find((r) => r.id === id) }),
  useGhosts: () => ({ data: mockDb.ghosts }),
  useSettings: () => [mockSettings, mockSaveSettings],
  useMutation: () => jest.fn(),
}));
const mockRun = { status: 'idle' as 'idle' | 'active', focused: true };
jest.mock('@/state/use-run', () => ({ useRun: () => ({ status: mockRun.status }) }));
jest.mock('@/state/controller-instance', () => ({ runController: { startRun: jest.fn(async () => undefined) } }));
jest.mock('@/dev/sample-data', () => ({
  ...jest.requireActual<object>('@/dev/sample-data'),
  startSimulatedRun: jest.fn(async () => () => undefined),
}));
const mockWarmup = { permission: 'granted', quality: 'good', accuracy: 4, refresh: jest.fn() };
jest.mock('@/features/run/use-warmup', () => ({ useWarmup: () => mockWarmup }));
jest.mock('@/features/run/permissions', () => ({ ...jest.requireActual<object>('@/features/run/permissions'), ensureRunPermissions: jest.fn(async () => false) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useIsFocused: () => mockRun.focused }));

const run = (id: string, finishSec: number, startedAt: number, mode: RunRecord['mode'] = 'route') =>
  ({
    id,
    routeId: 'loop',
    mode,
    status: 'completed',
    source: 'gps',
    isSample: false,
    startedAt,
    finishSec,
    summary: { route: { completed: true, baselineFinalAdvantage: 5, ghostFinalAdvantage: null, baselineSeries: [], ghostSeries: [] } } as unknown as RunSummary,
  }) as RunRecord;

/** The route's 25:38 reference run, with a target 40 s faster. */
function route(o: Partial<RouteRecord> = {}): RouteRecord {
  return {
    id: 'loop',
    name: 'Riverside Loop',
    elevationGain: 54,
    geometry: { length: 5140, points: [] },
    climbs: [],
    baselineRunId: 'ref',
    referenceRunId: 'ref',
    target: { kind: 'improvementSeconds', seconds: 40 },
    comparisonMode: 'both',
    isSample: false,
    ...o,
  } as unknown as RouteRecord;
}

beforeEach(() => {
  jest.clearAllMocks();
  selectRoute(null);
  setRunMode('route');
  setOpponent('reference');
  selectAnywhereGhost(null);
  mockDb.ghosts = [];
  mockDb.routes = [{ id: 'loop', name: 'Riverside Loop' } as RouteListItem];
  mockDb.error = null;
  mockDb.route = route();
  mockDb.runs = [run('ref', 1538, 1, 'record')];
  mockSettings = { countdownSec: 0 };
  mockWarmup.permission = 'granted';
  mockRun.status = 'idle';
  mockRun.focused = true;
  while (takeIncomingGhost() !== null);
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('Run tab: what it offers', () => {
  it('waits for the saved routes before it calls a route the first one or lets you start', async () => {
    mockDb.routes = undefined;
    await render(<RunSetup />);
    expect(screen.queryByText(/Record your first route|Record a new route/)).toBeNull();
    expect(screen.queryByText(/Load sample data/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Start|Simulated/ })).toBeNull();
    mockDb.routes = [{ id: 'loop', name: 'Riverside Loop' } as RouteListItem];
    await screen.rerender(<RunSetup />);
    expect(screen.getByText('Riverside Loop')).toBeTruthy();
    expect(button('Start Run')).toBeEnabled();
  });

  it('offers the first recording, and the sample data, when there are no routes', async () => {
    mockDb.routes = [];
    await render(<RunSetup />);
    expect(screen.getByText('Record your first route')).toBeTruthy();
    expect(screen.getByText(/Load sample data in Settings/)).toBeTruthy();
    expect(button('Start Recording')).toBeEnabled();
    expect(screen.queryByText('Saved Route')).toBeNull();
  });

  it('New Route isn’t called the first when you have routes', async () => {
    await render(<RunSetup />);
    await fireEvent.press(screen.getByRole('tab', { name: 'New Route' }));
    expect(screen.getByText('Record a new route')).toBeTruthy();
    expect(screen.queryByText('Riverside Loop')).toBeNull();
    expect(screen.queryByText(/Load sample data/)).toBeNull();
    expect(button('Start Recording')).toBeEnabled();
  });

  it('is set by the button that opened it, though it stays open behind the other tabs', async () => {
    await render(<RunSetup />);
    expect(button('Start Run')).toBeEnabled();
    // Routes > Record New Route
    await act(async () => setRunMode('record'));
    expect(button('Start Recording')).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'New Route', selected: true })).toBeTruthy();
    // a route's Run This Route
    await act(async () => setRunMode('route'));
    expect(button('Start Run')).toBeEnabled();
  });

  it('still records when the routes can’t be read', async () => {
    mockDb.routes = undefined;
    mockDb.error = new Error('disk');
    await render(<RunSetup />);
    expect(screen.getByText('Record a new route')).toBeTruthy();
    expect(button('Start Recording')).toBeEnabled();
  });
});

describe('Run tab: the ghost you race', () => {
  it('runs to the target when there is one', async () => {
    await render(<RunSetup />);
    expect(screen.getByLabelText('Your ghost: 24:58, target')).toBeTruthy();
    expect(screen.getByText('Your ghost is your reference run, 0:40 faster.')).toBeTruthy();
  });

  it('is the reference run itself when Compare Against leaves the target out', async () => {
    mockDb.route = route({ comparisonMode: 'baseline' });
    await render(<RunSetup />);
    expect(screen.getByLabelText('Your ghost: 25:38, your reference run')).toBeTruthy();
    // the target itself stays on show
    expect(button('Ghost Target, 24:58')).toBeTruthy();
  });

  it('is the reference run itself without a target', async () => {
    mockDb.route = route({ target: null });
    await render(<RunSetup />);
    expect(screen.getByLabelText('Your ghost: 25:38, your reference run')).toBeTruthy();
    expect(button('Ghost Target, None')).toBeTruthy();
    expect(screen.queryByText('Compare Against')).toBeNull();
  });

  it('is the reference run itself when the saved target gives no time against it (a damaged backup)', async () => {
    mockDb.route = route({ target: { kind: 'improvementSeconds', seconds: 2000 } });
    await render(<RunSetup />);
    expect(screen.getByLabelText('Your ghost: 25:38, your reference run')).toBeTruthy();
    expect(button('Ghost Target, None')).toBeTruthy();
  });

  it('follows Race Against: the target is taken from the chosen run', async () => {
    mockDb.runs.push(run('best', 1500, 2), run('latest', 1600, 3));
    await render(<RunSetup />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Best Run' }));
    expect(screen.getByLabelText('Your ghost: 24:20, target')).toBeTruthy();
    await fireEvent.press(button(/^Racing your best run, 25:00/));
    expect(router.push).toHaveBeenCalledWith('/run/best');
  });

  it('opens the Ghost Target sheet for the run you race', async () => {
    mockDb.runs.push(run('best', 1500, 2), run('latest', 1600, 3));
    await render(<RunSetup />);
    await fireEvent.press(button('Ghost Target, 24:58'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/target', params: { routeId: 'loop', runId: 'ref', opponent: 'reference' } });
    await fireEvent.press(screen.getByRole('tab', { name: 'Best Run' }));
    await fireEvent.press(button('Ghost Target, 24:20'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/target', params: { routeId: 'loop', runId: 'best', opponent: 'best' } });
  });

  it('opens the route picker from the header, and the raced run from its row', async () => {
    await render(<RunSetup />);
    await fireEvent.press(button(/^Riverside Loop/));
    expect(jest.mocked(router.push).mock.calls).toEqual([['/select-route']]);
    await fireEvent.press(button(/^Racing your reference, 25:38/));
    expect(jest.mocked(router.push).mock.calls).toEqual([['/select-route'], ['/run/ref']]);
  });
});

describe('Run tab: location access', () => {
  it('shows the access you just allowed from its row, and warms up GPS', async () => {
    mockWarmup.permission = 'undetermined';
    await render(<RunSetup />);
    await fireEvent.press(button('Location Access, Needed to record runs, Not Set'));
    expect(ensureRunPermissions).toHaveBeenCalledTimes(1);
    expect(mockWarmup.refresh).toHaveBeenCalledTimes(1);
  });

  it('asks for Always only until iOS has offered it', async () => {
    await render(<RunSetup />);
    await fireEvent.press(button('Start Run'));
    const [first] = jest.mocked(ensureRunPermissions).mock.calls[0];
    expect(first?.asked).toBe(false);
    await first?.remember();
    expect(mockSaveSettings).toHaveBeenCalledWith({ locationAlwaysAsked: true });
    await screen.unmount();
    mockSettings = { countdownSec: 0, locationAlwaysAsked: true };
    await render(<RunSetup />);
    await fireEvent.press(button('Start Run'));
    expect(jest.mocked(ensureRunPermissions).mock.calls[1][0]?.asked).toBe(true);
  });
});

const DAY_OF = (t: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(t);
const SAM_AT = new Date(2026, 11, 3, 7, 2).getTime();
const ALEX_AT = new Date(2026, 10, 28, 6, 30).getTime();

/** Sam's ghost on Riverside Loop (23:58 there; 5.14 km Anywhere), and Alexandra's, on no route of yours. */
function ghosts(): GhostItem[] {
  return [
    {
      ghostId: 'g-sam',
      homeRunId: 'sam-home',
      friendId: 'f-sam',
      friendName: 'Sam',
      startedAt: SAM_AT,
      addedAt: SAM_AT,
      distance: 5210,
      timeSec: 1438,
      simulated: false,
      isSample: false,
      routeName: 'Riverside Loop',
      anywhere: { distance: 5140, finishSec: 1438 },
      placements: [{ routeId: 'loop', runId: 'sam-loop', finishSec: 1438 }],
    },
    {
      ghostId: 'g-alex',
      homeRunId: 'alex-home',
      friendId: 'f-alex',
      friendName: 'Alexandra',
      startedAt: ALEX_AT,
      addedAt: ALEX_AT,
      distance: 5020,
      timeSec: 1570,
      simulated: false,
      isSample: false,
      routeName: null,
      anywhere: { distance: 5020, finishSec: 1570 },
      placements: [],
    },
  ];
}

/** Sam's placement on the route: a friend row, which listRuns leaves out. */
const samOnLoop = () => ({ ...run('sam-loop', 1438, SAM_AT), source: 'friend', ghostId: 'g-sam', friendId: 'f-sam' }) as RunRecord;

/** The Run type control's segments. */
const runTypes = () => within(screen.getByLabelText('Run type')).getAllByRole('tab').map((t) => t.props.accessibilityLabel);

describe('Run tab: friends’ ghosts', () => {
  beforeEach(() => {
    mockDb.ghosts = ghosts();
    mockDb.runs.push(samOnLoop());
  });

  it('offers Anywhere only when a ghost is long enough to race by distance', async () => {
    await render(<RunSetup />);
    expect(runTypes()).toEqual(['Saved Route', 'New Route', 'Anywhere']);
    await screen.unmount();
    mockDb.ghosts = ghosts().map((g) => ({ ...g, anywhere: null }));
    await render(<RunSetup />);
    expect(runTypes()).toEqual(['Saved Route', 'New Route']);
  });

  it('with no routes, a long enough ghost still offers Anywhere beside New Route', async () => {
    mockDb.routes = [];
    await render(<RunSetup />);
    expect(runTypes()).toEqual(['New Route', 'Anywhere']);
  });

  it('lists the friends’ ghosts on the route, with your own ghost first while Race Against is hidden', async () => {
    await render(<RunSetup />);
    expect(screen.getByText('Friends’ Ghosts'.toUpperCase())).toBeTruthy();
    expect(screen.getByText('You race a friend’s run as they ran it, without a target. It never counts as your run.')).toBeTruthy();
    expect(button('Your Ghost, Reference, 25:38, selected')).toBeTruthy();
    expect(button(`Sam, ${DAY_OF(SAM_AT)}, 23:58`)).toBeTruthy();
    // Alexandra's ghost isn't on this route
    expect(screen.queryByText('Alexandra')).toBeNull();
  });

  it('choosing Sam races his ghost: his card, no Ghost Target or Compare Against, and Start Run passes his ghost', async () => {
    jest.mocked(ensureRunPermissions).mockResolvedValueOnce(true);
    await render(<RunSetup />);
    await fireEvent.press(button(`Sam, ${DAY_OF(SAM_AT)}, 23:58`));
    expect(getSelection().routeGhostId).toBe('g-sam');
    expect(button(`Sam, ${DAY_OF(SAM_AT)}, 23:58, selected`)).toBeTruthy();
    expect(screen.getByLabelText(`Sam’s ghost: 23:58, ${DAY_OF(SAM_AT)}`)).toBeTruthy();
    expect(screen.getByText('No races against Sam yet.')).toBeTruthy();
    expect(screen.queryByText('Ghost Target')).toBeNull();
    expect(screen.queryByText('Compare Against'.toUpperCase())).toBeNull();
    await fireEvent.press(button(/^Racing Sam’s ghost/));
    expect(router.push).toHaveBeenLastCalledWith('/ghost/g-sam');
    await fireEvent.press(button('Start Run'));
    expect(runController.startRun).toHaveBeenCalledWith({ mode: 'route', routeId: 'loop', friendGhostId: 'g-sam', source: 'gps' });
  });

  it('the Your Ghost row goes back to your own ghost', async () => {
    selectRoute('loop');
    selectRouteGhost('g-sam');
    await render(<RunSetup />);
    await fireEvent.press(button(/^Your Ghost, Reference, 25:38/));
    expect(getSelection().routeGhostId).toBeNull();
    expect(screen.getByLabelText('Your ghost: 24:58, target')).toBeTruthy();
    expect(button('Ghost Target, 24:58')).toBeTruthy();
  });

  it('with Race Against shown, a friend chosen leaves no segment selected', async () => {
    mockDb.runs.push(run('best', 1500, 2), run('latest', 1600, 3));
    selectRoute('loop');
    selectRouteGhost('g-sam');
    await render(<RunSetup />);
    expect(screen.getAllByRole('tab', { name: /Reference|Best Run|Last Run/ }).some((t) => t.props.accessibilityState.selected)).toBe(false);
    // the Your Ghost row isn't needed: Race Against is the way back
    expect(screen.queryByRole('button', { name: /^Your Ghost/ })).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Best Run' }));
    expect(getSelection()).toMatchObject({ routeGhostId: null, opponent: 'best' });
    expect(screen.getByRole('tab', { name: 'Best Run', selected: true })).toBeTruthy();
  });

  it('a route whose reference is a friend’s ghost races that friend, without a Your Ghost row', async () => {
    mockDb.route = route({ referenceRunId: 'sam-loop', baselineRunId: 'sam-loop', target: null });
    mockDb.runs = [samOnLoop()];
    await render(<RunSetup />);
    expect(screen.getByLabelText(`Sam’s ghost: 23:58, ${DAY_OF(SAM_AT)}`)).toBeTruthy();
    expect(button(`Sam, ${DAY_OF(SAM_AT)}, 23:58, selected`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Your Ghost/ })).toBeNull();
    expect(screen.queryByText('Ghost Target')).toBeNull();
  });

  it('Anywhere: the card, the ghosts that can be raced, and Start Run races the chosen one by distance', async () => {
    jest.mocked(ensureRunPermissions).mockResolvedValueOnce(true);
    await render(<RunSetup />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Anywhere' }));
    expect(screen.getByText('Run anywhere. You race Sam’s time at each distance, and the race ends at 5.14 km.')).toBeTruthy();
    expect(screen.getByText('5.14 km · any streets')).toBeTruthy();
    expect(button(`Sam, Riverside Loop · 5.14 km · ${DAY_OF(SAM_AT)}, 23:58, selected`)).toBeTruthy();
    await fireEvent.press(button(`Alexandra, 5.02 km · ${DAY_OF(ALEX_AT)}, 26:10`));
    expect(getSelection().anywhereGhostId).toBe('g-alex');
    expect(screen.getByText('Run anywhere. You race Alexandra’s time at each distance, and the race ends at 5.02 km.')).toBeTruthy();
    // no route here: nothing to target or compare
    expect(screen.queryByText('Ghost Target')).toBeNull();
    expect(screen.queryByText('Riverside Loop')).toBeNull();
    await fireEvent.press(button('Start Run'));
    expect(runController.startRun).toHaveBeenCalledWith({ mode: 'distance', friendGhostId: 'g-alex', source: 'gps' });
    expect(router.push).toHaveBeenLastCalledWith('/live');
  });

  it('Anywhere: the countdown is titled “Anywhere vs Sam”', async () => {
    mockSettings = { countdownSec: 3 };
    jest.mocked(ensureRunPermissions).mockResolvedValueOnce(true);
    setRunMode('anywhere');
    await render(<RunSetup />);
    await fireEvent.press(button('Start Run'));
    const { getPendingStart } = jest.requireActual<typeof import('@/state/pending-start')>('@/state/pending-start');
    expect(getPendingStart()?.title).toBe('Anywhere vs Sam');
  });

  it('a simulated Anywhere run follows a loop 300 m longer than Sam’s distance, so it can finish', async () => {
    setRunMode('anywhere');
    await render(<RunSetup />);
    await fireEvent.press(button('Try a Simulated Run'));
    const [, points, opts] = jest.mocked(startSimulatedRun).mock.calls[0];
    expect(opts).toEqual({ mode: 'distance', friendGhostId: 'g-sam' });
    const length = points.slice(1).reduce((sum, p, i) => sum + haversine(points[i], p), 0);
    expect(length).toBeGreaterThan(5140 + 290);
    expect(length).toBeLessThan(5140 + 310);
  });

  it('falls back to a route when Anywhere is chosen but no ghost can be raced', async () => {
    mockDb.ghosts = [];
    setRunMode('anywhere');
    await render(<RunSetup />);
    expect(screen.getByText('Riverside Loop')).toBeTruthy();
    expect(button('Start Run')).toBeEnabled();
  });
});

describe('Run tab: a ghost that arrived', () => {
  const FILE = 'file:///private/var/mobile/Containers/Data/Application/A1/Documents/Inbox/sam.ghostpace';
  const pushedImport = () => jest.mocked(router.push).mock.calls.filter(([href]) => href === '/import-ghost').length;
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 800)));

  it('opens the import screen once the tab is shown and no run is going', async () => {
    await render(<RunSetup />);
    await act(async () => queueIncomingGhost(FILE));
    await settle();
    expect(pushedImport()).toBe(1);
  });

  it('waits while a run is going (the run screen stays), then opens it after', async () => {
    mockRun.status = 'active';
    queueIncomingGhost(FILE);
    await render(<RunSetup />);
    await settle();
    expect(pushedImport()).toBe(0);
    mockRun.status = 'idle';
    await screen.rerender(<RunSetup />);
    await settle();
    expect(pushedImport()).toBe(1);
  });

  it('not while another screen is over the tab', async () => {
    mockRun.focused = false;
    queueIncomingGhost(FILE);
    await render(<RunSetup />);
    await settle();
    expect(pushedImport()).toBe(0);
  });

  it('not when the import screen has already taken it (a file opened from Mail opens it itself)', async () => {
    await render(<RunSetup />);
    await act(async () => queueIncomingGhost(FILE));
    // the import screen opened by the link takes the file before the tab's moment has passed
    await act(async () => void takeIncomingGhost());
    await settle();
    expect(pushedImport()).toBe(0);
  });
});
