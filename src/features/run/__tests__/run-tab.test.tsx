import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import RunSetup from '@/app/(tabs)/(run)/index';
import { ensureRunPermissions } from '@/features/run/permissions';
import type { RunSummary } from '@/core';
import type { RouteListItem, RouteRecord, RunRecord } from '@/data';
import { selectRoute, setRunMode } from '@/state/selection';

let mockSettings: Record<string, unknown> = {};
const mockSaveSettings = jest.fn(async (_patch: object) => undefined);
const mockDb: { routes?: RouteListItem[]; error: Error | null; route?: RouteRecord; runs: RunRecord[] } = { error: null, runs: [] };
jest.mock('@/state/data-store', () => ({
  useRoutes: () => ({ data: mockDb.routes, error: mockDb.error }),
  useRoute: (id?: string) => ({ data: id !== undefined && id === mockDb.route?.id ? mockDb.route : undefined }),
  useRuns: () => ({ data: mockDb.runs }),
  useRunRecord: (id?: string) => ({ data: mockDb.runs.find((r) => r.id === id) }),
  useGhosts: () => ({ data: [] }),
  useSettings: () => [mockSettings, mockSaveSettings],
  useMutation: () => jest.fn(),
}));
jest.mock('@/state/use-run', () => ({ useRun: () => ({ status: 'idle' }) }));
jest.mock('@/state/controller-instance', () => ({ runController: {} }));
const mockWarmup = { permission: 'granted', quality: 'good', accuracy: 4, refresh: jest.fn() };
jest.mock('@/features/run/use-warmup', () => ({ useWarmup: () => mockWarmup }));
jest.mock('@/features/run/permissions', () => ({ ...jest.requireActual<object>('@/features/run/permissions'), ensureRunPermissions: jest.fn(async () => false) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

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
  mockDb.routes = [{ id: 'loop', name: 'Riverside Loop' } as RouteListItem];
  mockDb.error = null;
  mockDb.route = route();
  mockDb.runs = [run('ref', 1538, 1, 'record')];
  mockSettings = { countdownSec: 0 };
  mockWarmup.permission = 'granted';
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
