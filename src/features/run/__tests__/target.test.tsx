import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import TargetSheet from '@/app/target';
import type { RouteRecord, RunRecord } from '@/data';

let mockRoute: RouteRecord;
const route = (o: Partial<RouteRecord> = {}) =>
  ({
    id: 'loop',
    referenceRunId: 'recording',
    geometry: { length: 2000, points: [] },
    climbs: [],
    comparisonMode: 'ghost',
    target: { kind: 'improvementSeconds', seconds: 40 },
    ...o,
  }) as unknown as RouteRecord;
const recording = (halfway: number, finishSec: number, id = 'recording') =>
  ({ id, finishSec, summary: { route: { profile: { d: [0, 1000, 2000], t: [0, halfway, finishSec] } } } }) as unknown as RunRecord;
let mockRuns: Record<string, RunRecord> = {};
let mockParams: Record<string, string> = {};
/** What Save wrote: the parameters of `UPDATE routes SET target_json = ?, comparison_mode = ? WHERE id = ?`. */
const mockWrites: unknown[][] = [];
const mockDb = { runAsync: async (_sql: string, params: unknown[]) => void mockWrites.push(params) };
jest.mock('@/state/data-store', () => ({
  useRoute: () => ({ data: mockRoute }),
  useRunRecord: (id?: string) => ({ data: id ? mockRuns[id] : undefined }),
  useMutation: () => (fn: (db: unknown) => Promise<unknown>) => fn(mockDb),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn() }, useLocalSearchParams: () => mockParams }));

beforeEach(() => {
  mockRoute = route();
  mockRuns = { recording: recording(300, 600) };
  mockParams = { routeId: 'loop' };
  mockWrites.length = 0;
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
    mockRuns = { recording: recording(305, 601) };
    await render(<TargetSheet />);
    expect(screen.getByLabelText('Target Finish, 9:21')).toBeTruthy();
    expect(screen.getByLabelText('First Half, 4:44')).toBeTruthy();
    expect(screen.getByLabelText('Second Half, 4:37')).toBeTruthy();
  });

  it('a target with a fraction of a second: the halves and the plan’s finish match the target shown', async () => {
    // 600.7 − 40 = 560.7 s, shown as 9:21; its first half is 280.0 s
    mockRuns = { recording: recording(300, 600.7) };
    await render(<TargetSheet />);
    expect(screen.getByLabelText('Target Finish, 9:21')).toBeTruthy();
    expect(screen.getByLabelText('First Half, 4:40')).toBeTruthy();
    expect(screen.getByLabelText('Second Half, 4:41')).toBeTruthy();
    expect(screen.getByLabelText(/finish, 9:21$/)).toBeTruthy();
    // the rows before it are where the ghost is on the clock, which counts whole seconds
    expect(screen.getByLabelText(/^1\.50 km, .*, 7:00$/)).toBeTruthy();
  });

  it('opened for the run you race: its finish, and the target and plan made from it', async () => {
    mockRuns.best = recording(280, 560, 'best');
    mockParams = { routeId: 'loop', runId: 'best', opponent: 'best' };
    await render(<TargetSheet />);
    expect(screen.getByLabelText('Best Run Finish, 9:20')).toBeTruthy();
    expect(screen.getByLabelText('Target Finish, 8:40')).toBeTruthy();
    expect(screen.getByLabelText('Faster Than Best Run, 40 s')).toBeTruthy();
    expect(screen.getByLabelText('First Half, 4:20')).toBeTruthy();
    expect(screen.queryByText(/Reference/)).toBeNull();
    expect(screen.getByText(/keeps your best run’s pacing/)).toBeTruthy();
  });

  it('a saved target that gives no time against this run (a damaged backup) opens, and can be fixed', async () => {
    mockRoute = route({ target: { kind: 'improvementSeconds', seconds: 900 } });
    await render(<TargetSheet />);
    expect(screen.queryByLabelText(/^Target Finish/)).toBeNull();
    // + brings it within half the raced run's time
    await fireEvent.press(screen.getByRole('button', { name: 'Increase Seconds faster' }));
    expect(screen.getByLabelText('Target Finish, 5:00')).toBeTruthy();
  });
});

describe('Ghost Target sheet: Save', () => {
  const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save' }));

  it('a target set on a route left comparing with the reference is raced', async () => {
    // None was saved earlier, and it left the route at Reference
    mockRoute = route({ target: null, comparisonMode: 'baseline' });
    await render(<TargetSheet />);
    await save();
    expect(mockWrites).toEqual([[JSON.stringify({ kind: 'improvementSeconds', seconds: 30 }), 'both', 'loop']]);
  });

  it('None keeps the comparison you chose for when there is a target', async () => {
    await render(<TargetSheet />);
    await fireEvent.press(screen.getByRole('tab', { name: 'None' }));
    await save();
    expect(mockWrites).toEqual([[null, 'ghost', 'loop']]);
  });

  it('changing a target keeps Reference when you chose it', async () => {
    mockRoute = route({ comparisonMode: 'baseline' });
    await render(<TargetSheet />);
    await fireEvent.press(screen.getByRole('button', { name: 'Increase Seconds faster' }));
    await save();
    expect(mockWrites).toEqual([[JSON.stringify({ kind: 'improvementSeconds', seconds: 45 }), 'baseline', 'loop']]);
  });
});
