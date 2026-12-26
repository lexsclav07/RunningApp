/**
 * A friend's page under History (spec §11): your record against their ghosts, their ghosts, your races
 * against them on routes and anywhere, and their name.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import FriendPage from '@/app/(tabs)/history/friend/[friendId]';
import type { RunSummary } from '@/core';
import { renameFriend, type FriendRecord, type GhostItem, type PersistedRunConfig, type RouteListItem, type RunRecord } from '@/data';
import { formatDay, formatTime } from '@/ui/dates';

/** A race's day and time, as its row gives them. */
const formatDayTime = (ms: number) => `${formatDay(ms)} · ${formatTime(ms)}`;

const mockDb: { friends?: FriendRecord[]; ghosts?: GhostItem[]; runs?: RunRecord[]; routes?: RouteListItem[] } = {};
const mockMutate = jest.fn((fn: (db: object) => Promise<unknown>) => fn({}));
jest.mock('@/state/data-store', () => ({
  useFriends: () => ({ data: mockDb.friends }),
  useGhosts: () => ({ data: mockDb.ghosts }),
  useRuns: () => ({ data: mockDb.runs }),
  useRoutes: () => ({ data: mockDb.routes }),
  useMutation: () => mockMutate,
}));
jest.mock('@/data', () => ({ ...jest.requireActual<object>('@/data'), renameFriend: jest.fn(async () => undefined) }));
const mockParams = { friendId: 'sam' };
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Stack: { Screen: ({ options }: { options?: { title?: string } }) => React.createElement(Text, { testID: 'title' }, options?.title ?? '') },
    router: { push: jest.fn() },
    useLocalSearchParams: () => mockParams,
  };
});

const DAY = 86_400_000;
/** Sam's runs: 3 Dec and 28 Nov. */
const SAM_LOOP_AT = new Date(2026, 11, 3, 7, 2).getTime();
const SAM_ANYWHERE_AT = new Date(2026, 10, 28, 18, 30).getTime();

const ghost = (o: Partial<GhostItem>): GhostItem => ({
  ghostId: 'g-sam',
  homeRunId: 'sam-home',
  friendId: 'sam',
  friendName: 'Sam',
  startedAt: SAM_LOOP_AT,
  addedAt: SAM_LOOP_AT,
  distance: 5210,
  timeSec: 1438,
  simulated: false,
  isSample: false,
  routeName: 'Riverside Loop',
  anywhere: { distance: 5140, finishSec: 1438 },
  placements: [{ routeId: 'loop', runId: 'sam-loop', finishSec: 1438 }],
  ...o,
});

/** Your race `daysAgo` against Sam's ghost: won or lost by `margin` s; on the loop, or `anywhere` over 5.14 km. */
function race(id: string, daysAgo: number, margin: number | null, o: Partial<RunRecord> & { anywhere?: boolean; simulatedGhost?: boolean; friendId?: string } = {}): RunRecord {
  const { anywhere, simulatedGhost, friendId, ...rest } = o;
  const completed = margin !== null;
  const series = [{ d: 0, advantage: 0 }, { d: 5000, advantage: margin ?? 0 }];
  const config = {
    mode: anywhere ? 'distance' : 'route',
    routeId: anywhere ? null : 'loop',
    referenceRunId: anywhere ? 'sam-home' : 'sam-loop',
    opponent: 'friend',
    friend: { ghostId: anywhere ? 'g-sam-2' : 'g-sam', friendId: friendId ?? 'sam', name: 'Sam', finishSec: 1438, distance: anywhere ? 5140 : 5000, simulated: simulatedGhost ?? false },
  } as PersistedRunConfig;
  return {
    id,
    routeId: anywhere ? null : 'loop',
    mode: anywhere ? 'distance' : 'route',
    status: 'completed',
    source: 'gps',
    startedAt: new Date(2026, 11, 20, 7, 0).getTime() - daysAgo * DAY,
    finishSec: completed ? 1426 : null,
    distance: 5000,
    isSample: false,
    effort: null,
    note: null,
    friendId: null,
    ghostId: null,
    config,
    summary: {
      runSec: 1426,
      route: { completed, finishSec: completed ? 1426 : null, baselineFinalAdvantage: margin, ghostFinalAdvantage: null, baselineSeries: series, ghostSeries: [] },
    } as unknown as RunSummary,
    ...rest,
  } as RunRecord;
}

const races = () => [
  race('w1', 0, 12),
  race('w2', 1, 3, { anywhere: true }),
  race('l1', 2, -6),
  race('dnf', 3, null, { anywhere: true }),
  race('simulated', 4, 20, { source: 'simulated' }),
  race('vs simulated ghost', 5, 20, { simulatedGhost: true }),
  race('alex', 6, 9, { friendId: 'alex' }),
];

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.friends = [{ id: 'sam', name: 'Sam', sentKey: 'sam', createdAt: 0 }];
  mockDb.ghosts = [
    ghost({}),
    ghost({ ghostId: 'g-sam-2', homeRunId: 'sam-home-2', startedAt: SAM_ANYWHERE_AT, distance: 5020, timeSec: 1486, routeName: null, placements: [] }),
    ghost({ ghostId: 'g-alex', friendId: 'alex', friendName: 'Alexandra' }),
  ];
  mockDb.runs = races();
  mockDb.routes = [{ id: 'loop', name: 'Riverside Loop' } as RouteListItem];
});

/** The section headings, top to bottom. */
const headings = () => screen.getAllByRole('header').map((h) => h.props.children as string);

describe('Friend page', () => {
  it('is named after him, and leads with your record against him', async () => {
    await render(<FriendPage />);
    expect(screen.getByTestId('title').props.children).toBe('Sam');
    // two wins and a loss count; the simulated races don't, nor does the race not finished
    expect(screen.getByLabelText('vs Sam 2–1, wins–losses')).toBeTruthy();
    expect(headings()).toEqual(['SAM’S GHOSTS', 'YOUR RACES', 'FRIEND']);
  });

  it('lists his ghosts, by route or by distance, each opening its page', async () => {
    await render(<FriendPage />);
    expect(screen.queryByText('Alexandra')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Riverside Loop, 3 Dec, 23:58' }));
    expect(router.push).toHaveBeenCalledWith('/ghost/g-sam');
    await fireEvent.press(screen.getByRole('button', { name: '5.02 km, 28 Nov, 24:46' }));
    expect(router.push).toHaveBeenCalledWith('/ghost/g-sam-2');
  });

  it('lists your races against him, on routes and anywhere, with their results', async () => {
    await render(<FriendPage />);
    const [w1, w2, l1, dnf, simulated, simulatedGhost] = mockDb.runs!;
    expect(screen.getByRole('button', { name: `Riverside Loop, ${formatDayTime(w1.startedAt)}, 23:46, Beat Sam by 0:12` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Anywhere · 5.14 km, ${formatDayTime(w2.startedAt)}, 23:46, Beat Sam by 0:03` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Riverside Loop, ${formatDayTime(l1.startedAt)}, 23:46, Sam won by 0:06` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Anywhere · 5.14 km, ${formatDayTime(dnf.startedAt)}, DNF` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Riverside Loop, ${formatDayTime(simulated.startedAt)} · Simulated, 23:46, Beat Sam by 0:20` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `Riverside Loop, ${formatDayTime(simulatedGhost.startedAt)} · Simulated ghost, 23:46, Beat Sam by 0:20` })).toBeTruthy();
    expect(screen.getByText('Races with a simulated run, or against a simulated ghost, show their result but don’t count.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^Anywhere · 5.14 km, ${formatDayTime(w2.startedAt)}`) }));
    expect(router.push).toHaveBeenCalledWith('/run/w2');
  });

  it('renames him', async () => {
    let entered: ((text: string) => void) | undefined;
    jest.spyOn(Alert, 'prompt').mockImplementation((title, _message, callback, _type, value) => {
      expect([title, value]).toEqual(['Rename Friend', 'Sam']);
      entered = callback as (text: string) => void;
    });
    await render(<FriendPage />);
    await fireEvent.press(screen.getByRole('button', { name: 'Name, Sam' }));
    entered!('  Samuel  ');
    expect(jest.mocked(renameFriend).mock.calls[0].slice(1)).toEqual(['sam', 'Samuel']);
  });

  it('without a counted race: no record, and nothing raced says so', async () => {
    mockDb.runs = [];
    await render(<FriendPage />);
    expect(screen.queryByLabelText(/^vs Sam/)).toBeNull();
    expect(headings()).toEqual(['SAM’S GHOSTS', 'FRIEND']);
  });

  it('a friend who has gone keeps his races under the name they were run against', async () => {
    mockDb.friends = [];
    mockDb.ghosts = [];
    await render(<FriendPage />);
    expect(screen.getByTestId('title').props.children).toBe('Sam');
    expect(headings()).toEqual(['YOUR RACES']);
  });

  it('says so when there is nothing of his here', async () => {
    mockDb.friends = [];
    mockDb.ghosts = [];
    mockDb.runs = [];
    await render(<FriendPage />);
    expect(screen.getByText('Friend Not Found')).toBeTruthy();
  });

  it('is blank until everything has loaded', async () => {
    mockDb.routes = undefined;
    await render(<FriendPage />);
    expect(screen.queryAllByText(/./)).toEqual([]);
  });
});
