import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Redirect, router } from 'expo-router';
import type { ReactNode } from 'react';
import { Alert } from 'react-native';

import RunDetail from '@/app/run/[runId]';
import Summary from '@/app/summary/[runId]';
import type { FriendRecord, PersistedRunConfig, RouteRecord, RunRecord } from '@/data';
import { createRouteFromRun, deleteRun, updateRunNotes } from '@/data';
import { selectRoute, setRunMode } from '@/state/selection';

import { RunNotes } from '../RunNotes';

const mockDb: { run?: RunRecord; route?: RouteRecord; friends: FriendRecord[] } = { friends: [] };
const mockMutate = jest.fn((fn: (db: object) => Promise<unknown>) => fn({}));
jest.mock('@/state/data-store', () => ({
  useFriends: () => ({ data: mockDb.friends }),
  useRunRecord: () => ({ data: mockDb.run }),
  useRoute: () => ({ data: mockDb.route }),
  useMutation: () => mockMutate,
}));
jest.mock('@/data', () => ({
  ...jest.requireActual<object>('@/data'),
  updateRunNotes: jest.fn(async () => undefined),
  getRunEvents: jest.fn(async () => []),
  createRouteFromRun: jest.fn(),
  deleteRun: jest.fn(async () => undefined),
}));
jest.mock('@/core', () => ({
  ...jest.requireActual<object>('@/core'),
  buildRouteFromRecording: () => ({ geometry: { length: 5000, points: [] }, climbs: [], summary: {} }),
}));
jest.mock('@/state/selection', () => ({ selectRoute: jest.fn(), setRunMode: jest.fn() }));
// what the screen puts under the race graph shows; the report itself is tested on its own
jest.mock('@/features/runs/RunReport', () => ({ RunReport: ({ underGraph }: { underGraph?: ReactNode }) => underGraph ?? null }));
jest.mock('@/services/export', () => ({ shareRunGpx: jest.fn() }));
jest.mock('expo-router', () => ({
  Redirect: jest.fn(() => null),
  Stack: { Screen: () => null },
  router: { back: jest.fn(), push: jest.fn(), dismissAll: jest.fn() },
  useLocalSearchParams: () => ({ runId: 'run' }),
}));

function runRecord(o: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 'run',
    routeId: 'loop',
    mode: 'route',
    status: 'completed',
    source: 'gps',
    startedAt: new Date(2026, 11, 16, 7, 42).getTime(),
    finishSec: 1500,
    distance: 5000,
    isSample: false,
    effort: null,
    note: null,
    friendId: null,
    ghostId: null,
    summary: { route: { completed: true } },
    config: { mode: 'route', routeId: 'loop', referenceRunId: 'first', targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' },
    ...o,
  } as RunRecord;
}

/** Your run against Sam's ghost on the loop. */
const vsSam = (o: Partial<RunRecord> = {}): RunRecord => {
  const r = runRecord(o);
  const friend = { ghostId: 'g-sam', friendId: 'sam', name: 'Sam', finishSec: 1438, distance: 5000, simulated: false };
  return { ...r, config: { ...r.config, referenceRunId: 'sam-loop', opponent: 'friend', friend } as PersistedRunConfig };
};
/** A friend's row: Sam's ghost on the loop. */
const samsRow = () => runRecord({ id: 'sam-loop', mode: 'record', source: 'friend', friendId: 'sam', ghostId: 'g-sam' });
const redirectedTo = () => jest.mocked(Redirect).mock.calls.map(([props]) => props.href);

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.run = runRecord();
  mockDb.route = { id: 'loop', name: 'Loop', baselineRunId: 'first', referenceRunId: 'first', isSample: false } as RouteRecord;
  mockDb.friends = [];
});

describe('Summary: sending your ghost', () => {
  it('after a race against a friend, offers to send him yours under the race graph', async () => {
    mockDb.run = vsSam();
    await render(<Summary />);
    await fireEvent.press(screen.getByRole('button', { name: 'Send Sam Your Ghost…' }));
    expect(router.push).toHaveBeenCalledWith('/send-ghost/run');
    expect(screen.queryByRole('button', { name: 'Send Ghost…' })).toBeNull();
  });

  it('names him as he is called now', async () => {
    mockDb.run = vsSam();
    mockDb.friends = [{ id: 'sam', name: 'Samuel', sentKey: 'sam', createdAt: 0 }];
    await render(<Summary />);
    expect(screen.getByRole('button', { name: 'Send Samuel Your Ghost…' })).toBeTruthy();
  });

  it('otherwise offers Send Ghost… at the end', async () => {
    await render(<Summary />);
    await fireEvent.press(screen.getByRole('button', { name: 'Send Ghost…' }));
    expect(router.push).toHaveBeenCalledWith('/send-ghost/run');
  });

  it('never for a sample run', async () => {
    mockDb.run = runRecord({ isSample: true, source: 'simulated' });
    const { rerender } = await render(<Summary />);
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    mockDb.run = vsSam({ isSample: true, source: 'simulated' });
    await rerender(<Summary />);
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('says when your run took over from his ghost as the route’s reference', async () => {
    mockDb.run = vsSam();
    mockDb.route = { ...mockDb.route!, baselineRunId: 'sam-loop', referenceRunId: 'run' };
    await render(<Summary />);
    expect(screen.getByText('This run is now your ghost on Loop. Sam’s ghost stays under Friends’ Ghosts.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use as Reference' })).toBeNull();
    // your own reference says nothing of the kind
    mockDb.run = runRecord();
    await render(<Summary />);
    expect(screen.queryByText(/Friends’ Ghosts/)).toBeNull();
  });

  it('opens a friend’s row as his ghost', async () => {
    mockDb.run = samsRow();
    await render(<Summary />);
    expect(redirectedTo()).toEqual(['/ghost/g-sam']);
  });
});

describe('Run page: friends', () => {
  it('opens a friend’s row as his ghost', async () => {
    mockDb.run = samsRow();
    await render(<RunDetail />);
    expect(redirectedTo()).toEqual(['/ghost/g-sam']);
    expect(screen.queryByRole('button', { name: 'Use as Reference' })).toBeNull();
  });

  it('offers Send Ghost… first, except for a sample run', async () => {
    const { rerender } = await render(<RunDetail />);
    const actions = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string);
    expect(actions.slice(actions.indexOf('Send Ghost…'))).toEqual(['Send Ghost…', 'Export GPX', 'Delete Run']);
    await fireEvent.press(screen.getByRole('button', { name: 'Send Ghost…' }));
    expect(router.push).toHaveBeenCalledWith('/send-ghost/run');
    mockDb.run = runRecord({ isSample: true, source: 'simulated' });
    await rerender(<RunDetail />);
    expect(screen.queryByRole('button', { name: 'Send Ghost…' })).toBeNull();
  });
});

describe('Summary: Name Your Route', () => {
  beforeEach(() => {
    mockDb.run = runRecord({ mode: 'record', routeId: null, config: { autoPause: false } } as Partial<RunRecord>);
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  it('saves the route once, though Done on the keyboard is tapped while Save Route is working', async () => {
    let saved!: (route: RouteRecord) => void;
    jest.mocked(createRouteFromRun).mockImplementation(() => new Promise((resolve) => (saved = resolve)));
    await render(<Summary />);
    await fireEvent.changeText(screen.getByLabelText('Route name'), 'Harbour Loop');
    await fireEvent.press(screen.getByRole('button', { name: 'Save Route' }));
    await fireEvent(screen.getByLabelText('Route name'), 'submitEditing');
    await act(async () => saved({ id: 'harbour' } as RouteRecord));
    // and not again while the screen closes
    await fireEvent(screen.getByLabelText('Route name'), 'submitEditing');
    expect(jest.mocked(createRouteFromRun).mock.calls.map(([, args]) => args.name)).toEqual(['Harbour Loop']);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/routes/harbour');
    // the Run tab is set to race it
    expect(selectRoute).toHaveBeenCalledWith('harbour');
    expect(setRunMode).toHaveBeenCalledWith('route');
  });

  it('can be tried again when saving fails', async () => {
    jest.mocked(createRouteFromRun).mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce({ id: 'harbour' } as RouteRecord);
    await render(<Summary />);
    await fireEvent(screen.getByLabelText('Route name'), 'submitEditing');
    expect(Alert.alert).toHaveBeenCalledWith('Could Not Save Route', 'disk full');
    await fireEvent.press(screen.getByRole('button', { name: 'Save Route' }));
    expect(createRouteFromRun).toHaveBeenCalledTimes(2);
    expect(router.push).toHaveBeenCalledWith('/routes/harbour');
  });

  it('says a recording under 100 m is too short for a route, and offers only to delete it', async () => {
    mockDb.run = runRecord({ mode: 'record', routeId: null, summary: { distance: 69, runSec: 31 } } as Partial<RunRecord>);
    await render(<Summary />);
    expect(screen.getByText('Too Short for a Route')).toBeTruthy();
    const why = screen.getByText(/^69 m in 0:31\. A route needs at least 100 m, so this recording can’t become your ghost\.$/);
    // "100 m" never breaks between the number and its unit (the matcher reads the no-break space as a space)
    expect(why.props.children).toContain('100\u00a0m');
    expect(screen.queryByLabelText('Route name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save Route' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Recording' }));
    expect(deleteRun).toHaveBeenCalledWith(expect.anything(), 'run');
    expect(router.dismissAll).toHaveBeenCalled();
    expect(createRouteFromRun).not.toHaveBeenCalled();
  });

  it('offers a name for a recording of 100 m or more', async () => {
    mockDb.run = runRecord({ mode: 'record', routeId: null, summary: { distance: 100, runSec: 40 } } as Partial<RunRecord>);
    await render(<Summary />);
    expect(screen.getByLabelText('Route name')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Route' })).toBeTruthy();
  });
});

describe('Run page: Delete Run', () => {
  const alerted = () => {
    const [[title, message, buttons]] = jest.mocked(Alert.alert).mock.calls;
    return { title, message, buttons: (buttons ?? []).map((b) => b.text) };
  };
  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  it.each([
    ['the original baseline', { referenceRunId: 'later' }, 'This is the route’s original baseline. To delete it, open another run and choose Replace Original Baseline first.'],
    ['the reference', { baselineRunId: 'first', referenceRunId: 'run' }, 'This is the route’s reference. To delete it, open another run and choose Use as Reference first.'],
    [
      'both',
      { referenceRunId: 'run' },
      'This is the route’s reference and original baseline. To delete it, open another run and choose Use as Reference and Replace Original Baseline first.',
    ],
  ])('says what to do first when the run is %s', async (_, ids, message) => {
    mockDb.route = { ...mockDb.route!, baselineRunId: 'run', ...ids };
    await render(<RunDetail />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Run' }));
    expect(alerted()).toEqual({ title: 'Delete This Run?', message, buttons: ['Cancel'] });
  });

  it('asks before deleting any other run', async () => {
    await render(<RunDetail />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Run' }));
    expect(alerted()).toEqual({ title: 'Delete This Run?', message: 'This cannot be undone.', buttons: ['Cancel', 'Delete'] });
  });
});

describe('RunNotes', () => {
  const saves = () => jest.mocked(updateRunNotes).mock.calls.map(([, id, patch]) => ({ id, ...patch }));

  it('saves a note typed just before the screen closed', async () => {
    const { unmount } = await render(<RunNotes run={runRecord()} />);
    await fireEvent.changeText(screen.getByLabelText('Note'), 'Windy on the bridge');
    // Done in the header closes the screen; the field never reports that editing ended
    await unmount();
    expect(saves()).toEqual([{ id: 'run', note: 'Windy on the bridge' }]);
  });

  it('saves a note once, when editing ends and when the screen closes', async () => {
    const { unmount } = await render(<RunNotes run={runRecord({ note: 'Windy' })} />);
    const field = screen.getByLabelText('Note');
    await fireEvent.changeText(field, 'Windy and wet');
    await fireEvent(field, 'endEditing');
    await fireEvent(field, 'endEditing');
    await unmount();
    expect(saves()).toEqual([{ id: 'run', note: 'Windy and wet' }]);
  });

  it('saves nothing when the note is as it was', async () => {
    const { unmount } = await render(<RunNotes run={runRecord({ note: 'Windy' })} />);
    await fireEvent.changeText(screen.getByLabelText('Note'), 'Windy ');
    await unmount();
    expect(saves()).toEqual([]);
  });
});
