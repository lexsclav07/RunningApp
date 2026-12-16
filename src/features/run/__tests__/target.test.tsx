import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import TargetSheet from '@/app/target';
import type { RouteRecord, RunRecord } from '@/data';

const mockRoute = {
  id: 'loop',
  referenceRunId: 'recording',
  geometry: { length: 2000, points: [] },
  climbs: [],
  comparisonMode: 'ghost',
  target: { kind: 'improvementSeconds', seconds: 40 },
} as unknown as RouteRecord;
const recording = (halfway: number, finishSec: number) =>
  ({ id: 'recording', finishSec, summary: { route: { profile: { d: [0, 1000, 2000], t: [0, halfway, finishSec] } } } }) as unknown as RunRecord;
let mockRun = recording(300, 600);
jest.mock('@/state/data-store', () => ({
  useRoute: () => ({ data: mockRoute }),
  useRunRecord: () => ({ data: mockRun }),
  useMutation: () => jest.fn(),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn() }, useLocalSearchParams: () => ({ routeId: 'loop' }) }));

beforeEach(() => {
  mockRun = recording(300, 600);
});

describe('Ghost Target sheet', () => {
  it('has a line between every row of the Ghost section', async () => {
    await render(<TargetSheet />);
    const group = screen.getByLabelText('Target Finish, 9:20').parent!;
    const rows = ['Target Finish, 9:20', 'Faster Than Reference, 40 s', 'Average Pace, 4:40 /km', 'First Half, 4:40', 'Second Half, 4:40'];
    expect(rows.map((name) => group.children.indexOf(screen.getByLabelText(name)))).toEqual([0, 2, 4, 6, 8]);
  });

  it('shows two halves that add up to the target shown', async () => {
    // 284.7 s and 276.3 s: cut to whole seconds on their own they would be a second short of 9:21
    mockRun = recording(305, 601);
    await render(<TargetSheet />);
    expect(screen.getByLabelText('Target Finish, 9:21')).toBeTruthy();
    expect(screen.getByLabelText('First Half, 4:44')).toBeTruthy();
    expect(screen.getByLabelText('Second Half, 4:37')).toBeTruthy();
  });
});
