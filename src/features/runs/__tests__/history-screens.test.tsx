import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';

import CompareRuns from '@/app/(tabs)/history/compare';
import HistoryScreen from '@/app/(tabs)/history/index';
import RouteHistory from '@/app/(tabs)/history/[routeId]';
import RoutesScreen from '@/app/(tabs)/routes/index';
import type { RunSummary, TimeProfile } from '@/core';
import type { FriendRecord, GhostItem, PersistedRunConfig, RouteListItem, RouteRecord, RunRecord } from '@/data';
import { setRunMode } from '@/state/selection';
import { formatDay, formatDayTime, formatTime } from '@/ui/dates';
import { palettes } from '@/ui/theme';

const mockDb: { route?: RouteRecord; routes?: RouteListItem[]; runs?: RunRecord[]; friends?: FriendRecord[]; ghosts?: GhostItem[] } = {
  routes: [],
  runs: [],
};
jest.mock('@/state/data-store', () => ({
  useFriends: () => ({ data: mockDb.friends }),
  useGhosts: () => ({ data: mockDb.ghosts }),
  useRoutes: () => ({ data: mockDb.routes }),
  useRoute: () => ({ data: mockDb.route }),
  useRuns: () => ({ data: mockDb.runs }),
}));
/** The screen's focus effect: called when a test shows the screen again. */
const mockFocus: { effect?: () => void } = {};
jest.mock('@/state/selection', () => ({ setRunMode: jest.fn() }));
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn(), navigate: jest.fn() },
  useFocusEffect: (effect: () => void) => (mockFocus.effect = effect),
  useLocalSearchParams: () => ({ routeId: 'loop' }),
}));

const DAY = 86_400_000;
const LENGTH = 2000;

/** Even pacing to `finish` s, but `midway` s at half distance when given. */
const profile = (finish: number, midway = finish / 2): TimeProfile => ({ d: [0, LENGTH / 2, LENGTH], t: [0, midway, finish] });

function run(id: string, daysAgo: number, finish: number | null, margin: number | null, o: Partial<RunRecord> & { midway?: number } = {}): RunRecord {
  const { midway, ...rest } = o;
  const completed = finish !== null;
  const series = [{ d: 0, advantage: 0 }, { d: LENGTH, advantage: margin ?? 0 }];
  return {
    id,
    routeId: 'loop',
    mode: 'route',
    status: 'completed',
    source: 'gps',
    startedAt: Date.now() - daysAgo * DAY,
    finishSec: finish,
    distance: LENGTH,
    isSample: false,
    effort: null,
    note: null,
    friendId: null,
    ghostId: null,
    summary: {
      runSec: finish ?? 300,
      route: { completed, finishSec: finish, profile: profile(finish ?? 300, midway), baselineFinalAdvantage: margin, ghostFinalAdvantage: null, baselineSeries: series, ghostSeries: [] },
    } as unknown as RunSummary,
    ...rest,
  } as RunRecord;
}

const listed = (id: string, name: string, o: Partial<RouteListItem> = {}): RouteListItem => ({
  id,
  name,
  length: LENGTH,
  elevationGain: null,
  bestSec: 586,
  lastRunAt: Date.now() - DAY,
  runCount: 1,
  isSample: false,
  friendGhosts: 0,
  fromFriend: null,
  ...o,
});

/** The app comes back to the foreground (or goes to the background). */
async function appState(state: AppStateStatus) {
  for (const [, listener] of jest.mocked(AppState.addEventListener).mock.calls) await act(async () => void (listener as (s: AppStateStatus) => void)(state));
}

/** Sunday 13 Dec 2026, 7 pm: the last day of a week. */
const SUNDAY = new Date(2026, 11, 13, 19).getTime();
/** Sets the clock: the screens read it through Date.now. */
const clock = (ms: number) => jest.spyOn(Date, 'now').mockReturnValue(ms);
afterEach(() => {
  jest.restoreAllMocks();
});

/** The group headings on screen, top to bottom. */
const headings = () => screen.getAllByRole('header').map((h) => h.props.children as string);
const hidden = { includeHiddenElements: true };

beforeEach(() => {
  jest.mocked(AppState.addEventListener).mockClear();
  mockDb.route = {
    id: 'loop',
    name: 'Loop',
    climbs: [],
    geometry: { length: LENGTH, points: [] },
    baselineRunId: 'recording',
    referenceRunId: 'recording',
    isSample: false,
  } as unknown as RouteRecord;
  mockDb.runs = [
    run('simulated', 0, 590, 10, { source: 'simulated' }),
    run('won', 1, 586, 14, { midway: 300.3 }),
    run('lost', 3, 605, -5),
    run('dnf', 5, null, null),
    run('recording', 9, 600, 0, { mode: 'record' }),
  ];
  mockDb.routes = [listed('loop', 'Loop', { runCount: 5 })];
  mockDb.friends = [friend('sam', 'Sam'), friend('alex', 'Alexandra')];
  mockDb.ghosts = [];
});

const friend = (id: string, name: string): FriendRecord => ({ id, name, sentKey: name.toLowerCase(), createdAt: 0 });
const ghostOf = (friendId: string, ghostId: string): GhostItem =>
  ({ ghostId, homeRunId: `${ghostId}-home`, friendId, friendName: friendId, startedAt: 0, addedAt: 0, distance: 5000, timeSec: 1500, simulated: false, isSample: false, routeName: null, anywhere: null, placements: [] }) as GhostItem;
/** Your run `daysAgo` against `friendId`'s ghost: on the loop, or with `anywhere` by distance. */
function vs(friendId: string, id: string, daysAgo: number, margin: number | null, o: Partial<RunRecord> & { anywhere?: boolean; simulatedGhost?: boolean; name?: string } = {}): RunRecord {
  const { anywhere, simulatedGhost, name, ...rest } = o;
  const r = run(id, daysAgo, margin === null ? null : 600, margin, anywhere ? { routeId: null, mode: 'distance', ...rest } : rest);
  const config = {
    mode: r.mode,
    routeId: r.routeId,
    referenceRunId: `${friendId}-row`,
    opponent: 'friend',
    friend: { ghostId: `g-${friendId}`, friendId, name: name ?? friendId, finishSec: 610, distance: LENGTH, simulated: simulatedGhost ?? false },
  } as PersistedRunConfig;
  return { ...r, config };
}

describe('History tab: friends', () => {
  it('lists each friend after the routes, with your record against their ghosts', async () => {
    mockDb.runs!.push(
      vs('sam', 'w1', 1, 12),
      vs('sam', 'w2', 2, 3, { anywhere: true }),
      vs('sam', 'w3', 4, 1),
      vs('sam', 'l1', 6, -4, { anywhere: true }),
      vs('sam', 'l2', 8, -2),
    );
    mockDb.ghosts = [ghostOf('sam', 'g-sam'), ghostOf('alex', 'g-alex')];
    await render(<HistoryScreen />);
    expect(headings()).toEqual(['ROUTES', 'FRIENDS', 'THIS WEEK', 'LAST 8 WEEKS', 'PERSONAL RECORDS']);
    expect(screen.getByText('5 races · 3\u2060–\u20602 · Yesterday')).toBeTruthy();
    expect(screen.getByText('1 ghost · No races yet')).toBeTruthy();
    expect(screen.getByText('Your wins and losses against each friend’s ghosts, on routes and anywhere.')).toBeTruthy();
    // the one you raced last comes first
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string).filter((l) => /^(Sam|Alexandra),/.test(l));
    expect(names.map((l) => l.split(',')[0])).toEqual(['Sam', 'Alexandra']);
    await fireEvent.press(screen.getByRole('button', { name: /^Sam, / }));
    expect(router.push).toHaveBeenCalledWith('/history/friend/sam');
  });

  it('leaves races against friends out of each route’s ghost record', async () => {
    mockDb.runs!.push(vs('sam', 'w1', 1, 12), vs('sam', 'w2', 2, 8));
    await render(<HistoryScreen />);
    expect(screen.getByText('5 runs · Ghost 1\u2060–\u20601 · Yesterday')).toBeTruthy();
  });

  it('shows the result of simulated races but doesn’t count them', async () => {
    mockDb.runs = [vs('sam', 'simulated run', 1, 12, { source: 'simulated' }), vs('sam', 'simulated ghost', 2, 12, { simulatedGhost: true })];
    await render(<HistoryScreen />);
    expect(screen.getByText('2 races · Yesterday')).toBeTruthy();
  });

  it('names a friend who has gone by the name he had', async () => {
    mockDb.friends = [];
    mockDb.runs = [vs('sam', 'w1', 1, 12, { name: 'Sam' })];
    await render(<HistoryScreen />);
    expect(screen.getByRole('button', { name: /^Sam, 1 race/ })).toBeTruthy();
  });

  it('labels the sample friend as sample once his name no longer says so', async () => {
    mockDb.friends = [friend('sample', 'Sample Runner')];
    mockDb.ghosts = [{ ...ghostOf('sample', 'g-sample'), isSample: true }];
    const { rerender } = await render(<HistoryScreen />);
    expect(screen.getByText('1 ghost · No races yet')).toBeTruthy();
    mockDb.friends = [friend('sample', 'Riley')];
    await rerender(<HistoryScreen />);
    expect(screen.getByText('1 ghost · No races yet · Sample')).toBeTruthy();
  });

  it('isn’t empty with only races anywhere', async () => {
    mockDb.routes = [];
    mockDb.runs = [vs('sam', 'w1', 1, 12, { anywhere: true })];
    await render(<HistoryScreen />);
    expect(screen.queryByText('No Runs Yet')).toBeNull();
    expect(headings()[0]).toBe('FRIENDS');
    expect(screen.queryByText('ROUTES')).toBeNull();
  });

  it('is empty with only friends’ ghosts and no races', async () => {
    mockDb.routes = [];
    mockDb.runs = [];
    mockDb.ghosts = [ghostOf('sam', 'g-sam')];
    await render(<HistoryScreen />);
    expect(screen.getByText('No Runs Yet')).toBeTruthy();
  });

  it.each([
    ['friends', () => (mockDb.friends = undefined)],
    ['ghosts', () => (mockDb.ghosts = undefined)],
  ])('is blank until the %s have loaded', async (_, unload) => {
    unload();
    await render(<HistoryScreen />);
    expect(screen.queryAllByText(/./)).toEqual([]);
  });
});

describe('History tab', () => {
  it('gives each route its record against the ghost', async () => {
    mockDb.routes!.push(listed('other', 'Other', { runCount: 1 }));
    mockDb.runs!.push(run('elsewhere', 1, 586, 8, { routeId: 'other', source: 'simulated' }));
    await render(<HistoryScreen />);
    expect(screen.getByText('5 runs · Ghost 1\u2060–\u20601 · Yesterday')).toBeTruthy();
    // only a simulated race: nothing that counts
    expect(screen.getByText('1 run · Yesterday')).toBeTruthy();
    expect(screen.getByText('Your best time on each route, and your wins and losses against its ghost.')).toBeTruthy();
  });

  it('counts a sample route’s own sample runs', async () => {
    mockDb.routes = [listed('loop', 'Sample · Loop', { isSample: true, runCount: 2 })];
    mockDb.runs = [
      run('sample', 1, 586, 14, { isSample: true, source: 'simulated' }),
      run('tried out', 2, 605, -5, { source: 'simulated' }),
    ];
    await render(<HistoryScreen />);
    expect(screen.getByText('2 runs · Ghost 1\u2060–\u20600 · Yesterday')).toBeTruthy();
  });

  it('mentions the ghost under the routes only once a race counts', async () => {
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'simulated' || r.id === 'recording');
    await render(<HistoryScreen />);
    expect(screen.getByText('5 runs · Yesterday')).toBeTruthy();
    expect(screen.getByText('Your best time on each route.')).toBeTruthy();
  });

  it('opens on the routes and their ghosts', async () => {
    await render(<HistoryScreen />);
    expect(headings()).toEqual(['ROUTES', 'THIS WEEK', 'LAST 8 WEEKS', 'PERSONAL RECORDS']);
  });

  it.each([
    ['routes', () => (mockDb.routes = undefined)],
    ['runs', () => (mockDb.runs = undefined)],
  ])('is blank until the %s have loaded', async (_, unload) => {
    unload();
    await render(<HistoryScreen />);
    expect(screen.queryAllByText(/./)).toEqual([]);
  });

  it('gives the week’s distance to a tenth of a kilometre, so it fits its tile', async () => {
    mockDb.runs = [run('today', 0, 4483, 14, { distance: 15_412 })];
    const { rerender } = await render(<HistoryScreen />);
    expect(screen.getByLabelText('Distance 15.4 km')).toBeTruthy();
    mockDb.runs = [run('today', 0, 300, 14, { distance: 850 })];
    await rerender(<HistoryScreen />);
    expect(screen.getByLabelText('Distance 850 m')).toBeTruthy();
  });

  it('leaves out the pace of the 1 km record, which is its time', async () => {
    const fast = run('fast', 1, 1443, 14);
    fast.summary!.bestEfforts = [{ distance: 1000, sec: 259.6 }, { distance: 5000, sec: 1443 }];
    mockDb.runs = [fast];
    await render(<HistoryScreen />);
    const day = formatDay(fast.startedAt).replace(/ /g, '\u00a0');
    expect(screen.getByRole('button', { name: `1 km, ${day}, 4:19` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `5 km, 4:49\u00a0/km\u00a0· ${day}, 24:03` })).toBeTruthy();
  });

  it('labels the sample route once', async () => {
    mockDb.routes = [listed('loop', 'Sample · Loop', { isSample: true }), listed('renamed', 'My Loop', { isSample: true })];
    mockDb.runs = [];
    await render(<HistoryScreen />);
    expect(screen.getByText('1 run · Yesterday')).toBeTruthy();
    expect(screen.getByText('1 run · Yesterday · Sample')).toBeTruthy();
  });

  it('moves on to the new day and week when the app comes back to this tab', async () => {
    clock(SUNDAY);
    mockDb.runs = [run('sunday', 0, 586, null)];
    mockDb.routes = [listed('loop', 'Loop', { lastRunAt: SUNDAY })];
    await render(<HistoryScreen />);
    expect(screen.getByText('1 run · Today')).toBeTruthy();
    expect(screen.getByLabelText('Runs 1')).toBeTruthy();
    // Monday morning, the app was left in memory on History
    clock(SUNDAY + 13 * 3_600_000);
    await appState('background');
    expect(screen.getByText('1 run · Today')).toBeTruthy();
    await appState('active');
    expect(screen.getByText('1 run · Yesterday')).toBeTruthy();
    expect(screen.getByLabelText('Runs 0')).toBeTruthy();
  });

  it('shows the ghost before the first run', async () => {
    mockDb.routes = [];
    mockDb.runs = [];
    await render(<HistoryScreen />);
    expect(screen.getByText('No Runs Yet')).toBeTruthy();
    expect(screen.getByTestId('ghost-shape', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('Routes tab', () => {
  it('labels the sample route once', async () => {
    mockDb.routes = [listed('loop', 'Sample · Loop', { isSample: true }), listed('renamed', 'My Loop', { isSample: true })];
    await render(<RoutesScreen />);
    expect(screen.getByText('2.00 km · Yesterday')).toBeTruthy();
    expect(screen.getByText('2.00 km · Yesterday · Sample')).toBeTruthy();
  });

  it('says how long ago each route was run as of today, though the app stayed in memory', async () => {
    clock(SUNDAY);
    mockDb.routes = [listed('loop', 'Loop', { lastRunAt: SUNDAY })];
    await render(<RoutesScreen />);
    expect(screen.getByText('2.00 km · Today')).toBeTruthy();
    // Tuesday, back in the app
    clock(SUNDAY + 2 * DAY);
    await appState('active');
    expect(screen.getByText('2.00 km · 2 days ago')).toBeTruthy();
    // Wednesday, the tab shown again
    clock(SUNDAY + 3 * DAY);
    await act(async () => mockFocus.effect!());
    expect(screen.getByText('2.00 km · 3 days ago')).toBeTruthy();
  });

  it('opens the Run tab set to record, with or without routes', async () => {
    const { rerender } = await render(<RoutesScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Record New Route' }));
    expect(setRunMode).toHaveBeenLastCalledWith('record');
    expect(router.navigate).toHaveBeenLastCalledWith('/');
    jest.mocked(setRunMode).mockClear();
    mockDb.routes = [];
    await rerender(<RoutesScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Record a Route' }));
    expect(setRunMode).toHaveBeenLastCalledWith('record');
  });

  it('shows the ghost before the first route', async () => {
    mockDb.routes = [];
    await render(<RoutesScreen />);
    expect(screen.getByText('No Routes Yet')).toBeTruthy();
    expect(screen.getByTestId('ghost-shape', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('Route history', () => {
  it('has a Ghost Record tile, counting real runs only', async () => {
    await render(<RouteHistory />);
    const tile = screen.getByLabelText('Ghost Record 1–1, wins–losses vs the ghost');
    expect(within(tile).getByTestId('ghost-shape', hidden)).toBeTruthy();
  });

  it('has no Ghost Record tile until a race counts', async () => {
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'simulated' || r.id === 'recording');
    await render(<RouteHistory />);
    expect(screen.queryByText('Ghost Record')).toBeNull();
  });

  it('gives every tile a detail', async () => {
    await render(<RouteHistory />);
    const [simulated, won] = mockDb.runs!;
    expect(screen.getByLabelText(`Best 9:46, ${formatDay(won.startedAt)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Latest 9:50, ${formatDay(simulated.startedAt)}`)).toBeTruthy();
    expect(screen.getByLabelText('Average 9:55, 4 finishes')).toBeTruthy();
    expect(screen.getByLabelText('vs Baseline +00:10, faster')).toBeTruthy();
  });

  it('counts a single finish', async () => {
    mockDb.runs = [run('recording', 9, 600, 0, { mode: 'record' })];
    await render(<RouteHistory />);
    expect(screen.getByLabelText('Average 10:00, 1 finish')).toBeTruthy();
  });

  it('has the races before the hills and the totals', async () => {
    mockDb.route!.climbs = [{ startD: 0, endD: 1000, gain: 40, avgGrade: 0.04 }] as RouteRecord['climbs'];
    await render(<RouteHistory />);
    expect(headings()).toEqual(['FINISH TIMES', 'RUNS', 'HILL BESTS', 'SUMMARY']);
  });

  it('compares with the baseline to the second, as the times are shown', async () => {
    // both 24:45, though 0.8 s apart
    mockDb.runs = [run('close', 1, 1484.6, 0.8), run('recording', 9, 1485.4, 0, { mode: 'record' })];
    const { rerender } = await render(<RouteHistory />);
    expect(screen.getByLabelText('Latest 24:45, ' + formatDay(mockDb.runs[0].startedAt))).toBeTruthy();
    expect(screen.getByLabelText('vs Baseline 00:00, the same')).toBeTruthy();
    // 24:46 against 24:45, though 0.2 s apart
    mockDb.runs = [run('slower', 1, 1485.6, -0.2), run('recording', 9, 1485.4, 0, { mode: 'record' })];
    await rerender(<RouteHistory />);
    expect(screen.getByLabelText('Latest 24:46, ' + formatDay(mockDb.runs[0].startedAt))).toBeTruthy();
    expect(screen.getByLabelText('vs Baseline −00:01, slower')).toBeTruthy();
  });

  it('gives a hill’s shape and its times a line each', async () => {
    mockDb.route!.climbs = [{ startD: 0, endD: 1000, gain: 40, avgGrade: 0.04 }] as RouteRecord['climbs'];
    mockDb.runs = [run('latest', 1, 610, -10), run('best', 3, 600, 0)];
    await render(<RouteHistory />);
    const line = screen.getByText(/40 m up/).props.children as string;
    expect(line.split('\n').map((l) => l.replace(/\u00a0/g, ' '))).toEqual(['1.00 km · 40 m up · 4%', `set ${formatDay(mockDb.runs![1].startedAt)} · latest 5:05`]);
  });

  it('takes the bests from real runs only: a faster simulated run is listed, but is no best', async () => {
    mockDb.route!.climbs = [{ startD: 0, endD: 1000, gain: 40, avgGrade: 0.04 }] as RouteRecord['climbs'];
    mockDb.runs = [run('simulated', 0, 500, 90, { source: 'simulated' }), run('real', 2, 610, -10), run('recording', 9, 600, 0, { mode: 'record' })];
    await render(<RouteHistory />);
    const [simulated, , recording] = mockDb.runs;
    expect(screen.getByLabelText(`Best 10:00, ${formatDay(recording.startedAt)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Latest 8:20, ${formatDay(simulated.startedAt)}`)).toBeTruthy();
    // the hill: best 5:00 (the recording), latest the simulated run's 4:10
    const line = screen.getByText(/40 m up/).props.children as string;
    expect(line.split('\n')[1].replace(/\u00a0/g, ' ')).toBe(`set ${formatDay(recording.startedAt)} · latest 4:10`);
    expect(screen.getByLabelText(/^Hill 1.*, 5:00$/)).toBeTruthy();
  });

  it('counts simulated runs toward the bests on a route recorded with simulated GPS', async () => {
    mockDb.runs = [run('simulated', 0, 500, 90, { source: 'simulated' }), run('recording', 9, 600, 0, { mode: 'record', source: 'simulated' })];
    await render(<RouteHistory />);
    expect(screen.getByLabelText(`Best 8:20, ${formatDay(mockDb.runs[0].startedAt)}`)).toBeTruthy();
  });

  it('says each race’s result in its row, and nothing for the recording or an unfinished run', async () => {
    await render(<RouteHistory />);
    expect(screen.getByRole('button', { name: /9:46.*Beat your ghost by 0:14$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /10:05.*Ghost won by 0:05$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Simulated.*Beat your ghost by 0:10$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /DNF$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Baseline · Reference, 10:00$/ })).toBeTruthy();
  });

  it('marks each race W or L in its own row, and keeps the mark’s room in the others', async () => {
    await render(<RouteHistory />);
    const row = (name: RegExp) => within(screen.getByRole('button', { name }));
    const letters = (name: RegExp) => row(name).queryAllByText(/^[WL–]$/, hidden).map((t) => t.props.children);
    expect(letters(/9:46/)).toEqual(['W']);
    expect(letters(/10:05/)).toEqual(['L']);
    expect(letters(/DNF/)).toEqual([]);
    expect(letters(/Baseline/)).toEqual([]);
    const width = StyleSheet.flatten(row(/9:46/).getByLabelText('Beat your ghost by 0:14').props.style).width;
    expect(width).toBeGreaterThan(0);
    for (const name of [/9:46/, /10:05/, /DNF/, /Baseline/]) {
      expect(StyleSheet.flatten(row(name).getByTestId('race-mark-room').props.style).width).toBe(width);
    }
  });
});

describe('Route history: races against friends', () => {
  it('keeps them out of the ghost record, and says so', async () => {
    mockDb.runs = [run('won', 1, 586, 14), vs('sam', 'vs sam', 0, 12), vs('sam', 'lost to sam', 2, -6)];
    await render(<RouteHistory />);
    expect(screen.getByLabelText('Ghost Record 1–0, wins–losses vs the ghost')).toBeTruthy();
    expect(screen.getByText('Races against friends don’t count toward your ghost record.')).toBeTruthy();
  });

  it('marks each by who it was against, by the name he has now', async () => {
    mockDb.friends = [friend('sam', 'Samuel')];
    const races = [vs('sam', 'vs sam', 0, 12), vs('sam', 'lost to sam', 2, -6)];
    mockDb.runs = races;
    await render(<RouteHistory />);
    const day = (r: RunRecord) => formatDay(r.startedAt);
    expect(screen.getByRole('button', { name: `${day(races[0])}, vs\u00a0Samuel, 10:00, Beat Samuel by 0:12` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${day(races[1])}, vs\u00a0Samuel, 10:00, Samuel won by 0:06` })).toBeTruthy();
  });

  it('says both when simulated runs and friends’ races are left out', async () => {
    mockDb.runs!.push(vs('sam', 'vs sam', 0, 12));
    await render(<RouteHistory />);
    expect(screen.getByText('Simulated runs don\'t count toward your ghost record. Races against friends don’t count toward your ghost record.')).toBeTruthy();
  });
});

describe('Route history rows', () => {
  /** What a row says between its date and its time. */
  const factsOf = (r: RunRecord) => {
    const label = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string).find((l) => l.includes(formatDay(r.startedAt)))!;
    return label.slice(formatDay(r.startedAt).length).split(', ').slice(1, -1).join(', ').replace(/\u00a0/g, ' ');
  };

  it('keep to what fits on one line: no note, and no effort beside two labels', async () => {
    const o = { mode: 'record', effort: 5, note: 'Windy' } as const;
    mockDb.runs = [
      run('rated', 1, null, null, { effort: 7, note: 'Legs felt good' }),
      run('tried out', 2, null, null, { source: 'simulated', effort: 8 }),
      run('recording', 9, 600, 0, o),
    ];
    await render(<RouteHistory />);
    expect(mockDb.runs.map(factsOf)).toEqual(['Effort 7', 'Simulated · Effort 8', 'Baseline · Reference']);
  });

  it('label sample runs as the route does, not as simulated', async () => {
    const sample = { isSample: true, source: 'simulated', effort: 6, note: 'Windy' } as const;
    mockDb.route = { ...mockDb.route!, name: 'Sample · Loop', isSample: true };
    mockDb.runs = [run('race', 2, null, null, sample), run('recording', 9, 600, 0, { ...sample, mode: 'record' })];
    const { rerender } = await render(<RouteHistory />);
    expect(mockDb.runs.map(factsOf)).toEqual(['Effort 6', 'Baseline · Reference']);
    // renamed, so the title no longer says it
    mockDb.route = { ...mockDb.route, name: 'My Loop' };
    await rerender(<RouteHistory />);
    expect(mockDb.runs.map(factsOf)).toEqual(['Sample · Effort 6', 'Baseline · Reference · Sample']);
  });

  it('say why a simulated race isn’t in the record above', async () => {
    const footer = /Simulated runs don.t count toward your ghost record\./;
    const { rerender } = await render(<RouteHistory />);
    expect(screen.getByText(footer)).toBeTruthy();
    // without a result there's nothing to explain
    mockDb.runs = [run('simulated', 0, null, null, { source: 'simulated' }), run('won', 1, 586, 14)];
    await rerender(<RouteHistory />);
    expect(screen.queryByText(footer)).toBeNull();
    // sample races do count on a sample route
    mockDb.route = { ...mockDb.route!, isSample: true };
    mockDb.runs = [run('sample', 1, 586, 14, { source: 'simulated', isSample: true })];
    await rerender(<RouteHistory />);
    expect(screen.queryByText(footer)).toBeNull();
  });

  it('show the time of day only to tell apart runs on one day', async () => {
    const morning = new Date(2026, 10, 3, 7, 42).getTime();
    mockDb.runs = [
      run('evening', 0, 590, 5, { startedAt: new Date(2026, 10, 3, 18, 5).getTime() }),
      run('morning', 0, 600, 3, { startedAt: morning }),
      run('day before', 0, 610, 2, { startedAt: morning - DAY }),
    ];
    await render(<RouteHistory />);
    expect(screen.getAllByRole('button', { name: new RegExp(`^${formatDay(morning)}, `) })).toHaveLength(2);
    expect(screen.getByText(formatTime(morning))).toBeTruthy();
    expect(screen.getByRole('button', { name: `${formatDay(morning - DAY)}, 10:10, Beat your ghost by 0:02` })).toBeTruthy();
  });
});

describe('Compare', () => {
  const colorOf = (text: string) => StyleSheet.flatten(screen.getAllByText(text)[0].props.style).color;

  it('shows no difference in neither the ahead nor the behind colour', async () => {
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'won' || r.id === 'recording');
    await render(<CompareRuns />);
    // 300.3 s against 300 s halfway: nothing to the second
    expect(colorOf('00:00')).toBe(palettes.light.secondaryLabel);
    expect(colorOf('+00:14')).toBe(palettes.light.aheadText);
  });

  it('keeps each time on one line at any text size, so the last column is never cut off', async () => {
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'won' || r.id === 'recording');
    await render(<CompareRuns />);
    const cell = { numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: 1.35 };
    expect(screen.getByText('+00:14').props).toMatchObject(cell);
    expect(screen.getByText('1.00 km').props).toMatchObject(cell);
  });

  it('shows a run that was behind in the behind colour', async () => {
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'lost' || r.id === 'recording');
    await render(<CompareRuns />);
    expect(colorOf('−00:05')).toBe(palettes.light.behindText);
  });

  it('subtracts the times as they are shown, and shows them as the list does', async () => {
    mockDb.runs = [run('won', 1, 1484.6, 0.8, { midway: 742.3 }), run('recording', 9, 1485.4, 0, { mode: 'record', midway: 742.7 })];
    const { rerender } = await render(<CompareRuns />);
    // both 24:45 in the list and at the finish, though 0.8 s apart
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      expect.stringContaining('24:45, Run B'),
      expect.stringContaining('24:45, Run A'),
    ]);
    expect(screen.getByLabelText('2.00 km: A 24:45, B 24:45, B 00:00')).toBeTruthy();
    // 12:23 and 12:22, though 0.4 s apart
    expect(screen.getByLabelText('1.00 km: A 12:23, B 12:22, B +00:01')).toBeTruthy();
    expect(colorOf('+00:01')).toBe(palettes.light.aheadText);
    // 24:46 against 24:45, though 0.2 s apart
    mockDb.runs = [run('slower', 1, 1485.6, -0.2), run('recording', 9, 1485.4, 0, { mode: 'record' })];
    await rerender(<CompareRuns />);
    expect(screen.getByLabelText('2.00 km: A 24:45, B 24:46, B −00:01')).toBeTruthy();
    expect(colorOf('−00:01')).toBe(palettes.light.behindText);
  });

  it('says which run is A, which is B and which isn’t chosen', async () => {
    const said = () => screen.getAllByRole('button').map((b) => (b.props.accessibilityLabel as string).split(', ').slice(-2).join(', '));
    await render(<CompareRuns />);
    expect(said()).toEqual(['9:50, Not selected', '9:46, Run B', '10:05, Not selected', '10:00, Run A']);
    // a third run takes the first one's place
    await fireEvent.press(screen.getByRole('button', { name: /10:05/ }));
    expect(said()).toEqual(['9:50, Not selected', '9:46, Run A', '10:05, Run B', '10:00, Not selected']);
  });

  it('labels a simulated run, and compares the baseline with a real run unless there is none', async () => {
    const [simulated] = mockDb.runs!;
    const { rerender } = await render(<CompareRuns />);
    expect(screen.getByRole('button', { name: `${formatDay(simulated.startedAt)}, Simulated, 9:50, Not selected` })).toBeTruthy();
    expect(screen.getByRole('button', { name: /9:46, Run B$/ })).toBeTruthy();
    mockDb.runs = mockDb.runs!.filter((r) => r.id === 'simulated' || r.id === 'recording');
    await rerender(<CompareRuns />);
    expect(screen.getByRole('button', { name: /Simulated, 9:50, Run B$/ })).toBeTruthy();
    // a sample route's runs are all simulated, and are the ones to compare
    mockDb.route = { ...mockDb.route!, name: 'Sample · Loop', isSample: true };
    mockDb.runs = [
      run('tried out', 0, 590, 10, { source: 'simulated' }),
      run('sample', 1, 586, 14, { source: 'simulated', isSample: true }),
      run('recording', 9, 600, 0, { mode: 'record', source: 'simulated', isSample: true }),
    ];
    await rerender(<CompareRuns />);
    expect(screen.getByRole('button', { name: /9:46, Run B$/ })).toBeTruthy();
  });

  it('tells apart two runs on one day, in the list and above the table', async () => {
    const morning = new Date(2026, 10, 3, 7, 42).getTime();
    const evening = new Date(2026, 10, 3, 18, 5).getTime();
    mockDb.runs = [
      run('evening', 0, 590, 10, { startedAt: evening }),
      run('recording', 0, 600, 0, { mode: 'record', startedAt: morning }),
      run('day before', 0, 610, -10, { startedAt: morning - DAY }),
    ];
    await render(<CompareRuns />);
    const at = (t: number) => formatTime(t).replace(/ /g, '\u00a0');
    expect(screen.getByRole('button', { name: `${formatDay(evening)}, ${at(evening)}, 9:50, Run B` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${formatDay(morning)}, ${at(morning)}\u00a0· Baseline\u00a0· Reference, 10:00, Run A` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${formatDay(morning - DAY)}, 10:10, Not selected` })).toBeTruthy();
    expect(headings()[1]).toBe(`A ${formatDayTime(morning)} · B ${formatDayTime(evening)}`.toUpperCase());
    // on different days, the day says it
    await fireEvent.press(screen.getByRole('button', { name: /10:10/ }));
    expect(headings()[1]).toBe(`A ${formatDay(evening)} · B ${formatDay(morning - DAY)}`.toUpperCase());
  });
});
