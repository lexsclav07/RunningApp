import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import RouteDetail from '@/app/(tabs)/routes/[id]';
import type { FriendRecord, GhostItem, RouteRecord, RunRecord } from '@/data';
import { formatDayTime } from '@/ui/dates';

const mockDb: { route?: RouteRecord; runs: RunRecord[]; friendRows: RunRecord[]; ghosts: GhostItem[]; friends: FriendRecord[] } = {
  runs: [],
  friendRows: [],
  ghosts: [],
  friends: [],
};
jest.mock('@/state/data-store', () => ({
  useRoute: () => ({ data: mockDb.route }),
  useRuns: () => ({ data: mockDb.runs }),
  // your runs, and friends' rows, which a list of runs leaves out
  useRunRecord: (id?: string) => ({ data: [...mockDb.runs, ...mockDb.friendRows].find((r) => r.id === id) ?? null }),
  useGhosts: () => ({ data: mockDb.ghosts }),
  useFriends: () => ({ data: mockDb.friends }),
  useMutation: () => jest.fn(),
}));
jest.mock('@/features/charts/Charts', () => ({ RouteShape: () => null, ElevationProfile: () => null }));
jest.mock('@/services/export', () => ({ shareRouteGpx: jest.fn() }));
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn(), back: jest.fn(), navigate: jest.fn() },
  useLocalSearchParams: () => ({ id: 'loop' }),
}));

const run = (id: string, finishSec: number, o: Partial<RunRecord> = {}) =>
  ({ id, routeId: 'loop', mode: 'route', status: 'completed', source: 'gps', isSample: false, startedAt: 1, finishSec, ...o }) as RunRecord;

beforeEach(() => {
  mockDb.route = {
    id: 'loop',
    name: 'Loop',
    geometry: { length: 5000, points: [], elevationReliable: false, isLoop: true },
    climbs: [],
    elevationGain: null,
    baselineRunId: 'recording',
    referenceRunId: 'recording',
    target: { kind: 'improvementSeconds', seconds: 30 },
    comparisonMode: 'both',
    isSample: false,
  } as unknown as RouteRecord;
  mockDb.runs = [run('simulated', 1300, { source: 'simulated' }), run('real', 1450), run('recording', 1500, { mode: 'record' })];
  mockDb.friendRows = [];
  mockDb.ghosts = [];
  mockDb.friends = [];
});

/** Sam's run, 3 Dec. */
const SAM_AT = new Date(2026, 11, 3, 7, 2).getTime();
const samsGhost = (o: Partial<GhostItem> = {}): GhostItem => ({
  ghostId: 'g-sam',
  homeRunId: 'sam-home',
  friendId: 'sam',
  friendName: 'Sam',
  startedAt: SAM_AT,
  addedAt: SAM_AT,
  distance: 5210,
  timeSec: 1500,
  simulated: false,
  isSample: false,
  routeName: 'Riverside Loop',
  anywhere: { distance: 5140, finishSec: 1500 },
  placements: [{ routeId: 'loop', runId: 'sam-loop', finishSec: 1438 }],
  ...o,
});

describe('Route page: friends’ ghosts', () => {
  it('lists the friends’ ghosts on the route after your runs, each opening its page', async () => {
    mockDb.ghosts = [samsGhost(), samsGhost({ ghostId: 'g-alex', friendId: 'alex', friendName: 'Alexandra', placements: [{ routeId: 'other', runId: 'x', finishSec: 1 }] })];
    await render(<RouteDetail />);
    const headers = screen.getAllByRole('header').map((h) => h.props.children as string);
    expect(headers.indexOf('FRIENDS’ GHOSTS')).toBe(headers.indexOf('RUNS (3)') + 1);
    expect(screen.queryByText('Alexandra')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Sam, 3 Dec, 23:58' }));
    expect(router.push).toHaveBeenCalledWith('/ghost/g-sam');
  });

  it('has no such section without one', async () => {
    await render(<RouteDetail />);
    expect(screen.queryByText('FRIENDS’ GHOSTS')).toBeNull();
  });

  it('calls a reference or baseline from a friend his ghost, by the name he has now', async () => {
    mockDb.route = { ...mockDb.route!, baselineRunId: 'sam-loop', referenceRunId: 'sam-loop' };
    mockDb.friendRows = [run('sam-loop', 1438, { mode: 'record', source: 'friend', friendId: 'sam', ghostId: 'g-sam' })];
    mockDb.friends = [{ id: 'sam', name: 'Samuel', sentKey: 'sam', createdAt: 0 }];
    await render(<RouteDetail />);
    await fireEvent.press(screen.getByRole('button', { name: 'Reference, Samuel’s ghost, 23:58' }));
    expect(router.push).toHaveBeenCalledWith('/ghost/g-sam');
    expect(screen.getByRole('button', { name: 'Original Baseline, Samuel’s ghost, 23:58' })).toBeTruthy();
  });

  it('still names your own reference run by its day', async () => {
    await render(<RouteDetail />);
    await fireEvent.press(screen.getByRole('button', { name: `Reference, ${formatDayTime(1)}, 25:00` }));
    expect(router.push).toHaveBeenCalledWith('/run/recording');
  });

  it('says that deleting the route keeps its friends’ ghosts', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockDb.ghosts = [samsGhost()];
    const { rerender } = await render(<RouteDetail />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Route' }));
    expect(jest.mocked(Alert.alert).mock.calls[0][1]).toBe(
      'The route and all of its runs will be deleted. This cannot be undone. Friends’ ghosts stay under History › Friends.',
    );
    mockDb.ghosts = [];
    await rerender(<RouteDetail />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Route' }));
    expect(jest.mocked(Alert.alert).mock.calls[1][1]).toBe('The route and all of its runs will be deleted. This cannot be undone.');
  });
});

describe('Route page', () => {
  it('takes the best time from real runs only, as the Routes list does', async () => {
    await render(<RouteDetail />);
    expect(screen.getByLabelText('Best Time, 24:10')).toBeTruthy();
  });

  it('counts simulated runs on a route recorded with simulated GPS', async () => {
    mockDb.runs = [run('simulated', 1300, { source: 'simulated' }), run('recording', 1500, { mode: 'record', source: 'simulated' })];
    await render(<RouteDetail />);
    expect(screen.getByLabelText('Best Time, 21:40')).toBeTruthy();
  });

  it('shows a saved target that gives no time against the reference (a damaged backup) as none', async () => {
    mockDb.route = { ...mockDb.route!, target: { kind: 'improvementSeconds', seconds: 2000 } };
    await render(<RouteDetail />);
    expect(screen.getByLabelText('Ghost Target, None')).toBeTruthy();
  });
});
