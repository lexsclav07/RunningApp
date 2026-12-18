import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import RouteDetail from '@/app/(tabs)/routes/[id]';
import type { RouteRecord, RunRecord } from '@/data';

const mockDb: { route?: RouteRecord; runs: RunRecord[] } = { runs: [] };
jest.mock('@/state/data-store', () => ({
  useRoute: () => ({ data: mockDb.route }),
  useRuns: () => ({ data: mockDb.runs }),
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
