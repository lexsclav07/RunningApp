import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, processColor } from 'react-native';

import type { GapPoint, RunSummary, SplitResult } from '@/core';
import type { PersistedRunConfig, RouteRecord, RunRecord } from '@/data';
import { palettes } from '@/ui/theme';

import { RunReport } from '../RunReport';

let mockStored: RunRecord[] = [];
/** 'first' = nothing loaded yet, 'again' = refetching with the earlier data still there. */
let mockLoading: 'first' | 'again' | null = null;
jest.mock('@/state/data-store', () => ({
  useRuns: () => ({ data: mockStored, loading: false, error: null }),
  useRunRecord: (id?: string) => ({
    data: mockLoading === 'first' ? undefined : (mockStored.find((r) => r.id === id) ?? null),
    loading: mockLoading !== null,
    error: null,
  }),
}));

interface MapLine { color: string; width: number; coordinates: { latitude: number }[] }
let mockLines: MapLine[] = [];
jest.mock('expo-maps', () => ({
  AppleMaps: {
    MapColorScheme: {},
    View: ({ polylines }: { polylines: MapLine[] }) => {
      mockLines = polylines;
      return null;
    },
  },
}));

const { behind, aheadText, behindText, label, secondaryLabel, tertiaryLabel } = palettes.light;
const LENGTH = 5000;
const START = { lat: -33.86, lon: 151.2 };
const route = {
  id: 'loop',
  name: 'Riverside Loop',
  geometry: { points: [0, 1000, 2000, 3000, 4000, LENGTH].map((d) => ({ ...START, lat: START.lat + d / 111_320, d, ele: null })), length: LENGTH, isLoop: false, elevationReliable: false },
  climbs: [{ startD: 800, endD: 1400, gain: 30, avgGrade: 0.05, maxGrade: 0.08 }],
  baselineRunId: 'ref',
  referenceRunId: 'ref',
} as unknown as RouteRecord;

const ghostSeries = (final: number, toD = LENGTH): GapPoint[] => [
  { d: 0, advantage: 0 },
  { d: toD / 2, advantage: -6 },
  { d: toD, advantage: final },
];

interface Race {
  /** Final gap to the target ghost (s); null = no target. */
  ghost?: number | null;
  /** Final gap to the run itself (s). */
  raced?: number | null;
  series?: GapPoint[];
  finishSec?: number;
  previousBestSec?: number | null;
  completed?: boolean;
  splits?: SplitResult[];
  climbs?: NonNullable<RunSummary['route']>['climbs'];
  config?: Partial<PersistedRunConfig>;
  run?: Partial<RunRecord>;
}

/** A route run: by default a 24:16 finish against a 24:30 target, scaled from a 25:02 reference run. */
function race({ ghost = null, raced = null, series, finishSec = 1456, previousBestSec = null, completed = true, splits = [], climbs, config, run }: Race): RunRecord {
  const points = series ?? ghostSeries(ghost ?? raced ?? 0, completed ? LENGTH : 3000);
  const summary = {
    startedAt: 0, endedAt: 0, runSec: finishSec, movingSec: finishSec - 5, wallSec: finishSec, distance: completed ? LENGTH : 3000, avgPaceSecPerKm: 291, pauses: [],
    gps: { fixes: 1, accepted: 1, meanAccuracy: 5, poorFraction: 0, gaps: 0, longestGapSec: 0 },
    elevation: null,
    route: {
      completed, finishSec: completed ? finishSec : null, profile: { d: [], t: [] }, splits, climbs, previousBestSec,
      baselineFinalAdvantage: raced, ghostFinalAdvantage: ghost,
      baselineSeries: ghost === null ? points : [], ghostSeries: ghost === null ? [] : points,
      offRouteSec: 0,
    },
  } satisfies RunSummary;
  return {
    id: 'run', routeId: 'loop', mode: 'route', status: 'completed', source: 'gps', startedAt: Date.UTC(2026, 11, 15), endedAt: null,
    summary, finishSec: completed ? finishSec : null, distance: summary.distance, isSample: false, effort: null, note: null, friendId: null, ghostId: null,
    config: {
      mode: 'route', routeId: 'loop', referenceRunId: 'ref', targetFinishSec: ghost === null ? null : 1470, primary: ghost === null ? 'baseline' : 'ghost',
      checkpointInterval: null, source: 'gps', ...config,
    },
    ...run,
  };
}

/** The run that was raced: 25:02. */
const reference = race({ finishSec: 1502, run: { id: 'ref', mode: 'record' } });

const report = (run: RunRecord) => render(<RunReport run={run} route={route} />);
const styleOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style);
const colorOf = (text: string) => styleOf(text).color;
const graph = () => screen.queryByTestId('gap-ghost-line');
/** The graph's box, drawn or only held. */
const graphSpace = () => screen.container.queryAll((e) => StyleSheet.flatten(e.props.style)?.height === 180);
/** Gives the graph its width, as the phone's layout does, so that it draws. */
const layOut = (plot: ReturnType<typeof screen.getByLabelText>) =>
  fireEvent(plot, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 334, height: 180 } } });

beforeEach(() => {
  mockStored = [reference];
  mockLoading = null;
});

describe('RunReport: the race result', () => {
  it.each([
    ['won', 14, 'You beat your ghost by 0:14', aheadText],
    ['lost', -5, 'Your ghost won by 0:05', behindText],
    ['a dead heat', 0.3, 'Dead heat', label],
  ])('leads with the verdict: %s', async (_, ghost, text, color) => {
    await report(race({ ghost }));
    expect(colorOf(text)).toBe(color);
    expect(screen.getByText('FINISH TIME')).toBeTruthy();
    expect(screen.getByText('24:16')).toBeTruthy();
    // the ghost beside the verdict; the graph's own isn't drawn before its layout
    expect(screen.getByTestId('ghost-shape', { includeHiddenElements: true }).props.fill).toEqual(expect.objectContaining({ payload: processColor(label) }));
    // nothing on the page is larger than the result
    expect(styleOf('24:16').fontSize).toBeLessThanOrEqual(styleOf(text).fontSize!);
  });

  it('the margin, the target and the finish time add up', async () => {
    // 12.4 s inside 24:58; the clock itself would still read 24:45
    await report(race({ ghost: 12.4, raced: 52.7, finishSec: 1485.6, previousBestSec: 1490.4, config: { targetFinishSec: 1498 } }));
    expect(screen.getByLabelText('You beat your ghost by 0:12, target 24:58')).toBeTruthy();
    expect(screen.getByText('24:46')).toBeTruthy();
  });

  it('names the target it was', async () => {
    await report(race({ ghost: 14, raced: 46 }));
    expect(screen.getByText('target 24:30')).toBeTruthy();
    expect(screen.getByLabelText('You beat your ghost by 0:14, target 24:30')).toBeTruthy();
  });

  it('names the earlier run it was, without a target', async () => {
    await report(race({ raced: 46 }));
    expect(screen.getByText('You beat your ghost by 0:46')).toBeTruthy();
    expect(screen.getByText('your 25:02 reference run')).toBeTruthy();
    await report(race({ raced: 46, config: { opponent: 'best' } }));
    expect(screen.getByText('your 25:02 best run')).toBeTruthy();
    await report(race({ raced: 46, config: { opponent: 'latest' } }));
    expect(screen.getByText('your 25:02 last run')).toBeTruthy();
  });

  it('leaves the time out when the run it raced was deleted', async () => {
    mockStored = [];
    await report(race({ raced: 46 }));
    expect(screen.getByText('your reference run')).toBeTruthy();
  });

  it('names no run until its time has loaded', async () => {
    mockLoading = 'first';
    await report(race({ raced: 46 }));
    expect(screen.getByLabelText('You beat your ghost by 0:46')).toBeTruthy();
    expect(screen.queryByText(/reference run/)).toBeNull();
  });

  it.each([
    ['deleted', [], 'your reference run'],
    ['stored', [reference], 'your 25:02 reference run'],
  ])('keeps the name while data is fetched again, for example after saving a note: run %s', async (_, stored, text) => {
    mockStored = stored;
    mockLoading = 'again';
    await report(race({ raced: 46 }));
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('draws the whole race, once, at the top', async () => {
    await report(race({ ghost: 14 }));
    const plot = screen.getByLabelText('Ahead of your ghost by 14 seconds. Furthest ahead 14 seconds, furthest behind 6 seconds.');
    expect(StyleSheet.flatten(plot.props.style)).toMatchObject({ height: 180 });
    expect(screen.queryByText(/ahead \/ behind/i)).toBeNull();
  });

  it('an unfinished run shows the part it covered and no verdict', async () => {
    await report(race({ ghost: -7, raced: 18, completed: false, finishSec: 933 }));
    expect(screen.getByText('ROUTE NOT COMPLETED')).toBeTruthy();
    expect(screen.queryByText(/your ghost won|you beat|dead heat/i)).toBeNull();
    await layOut(screen.getByLabelText(/^Behind your ghost by 7 seconds\./));
    // the run stopped at 3 km, 300 of 5000 m wide in a 300 pt plot: the axis runs on to the route's end
    expect(screen.getByText('5 km')).toBeTruthy();
    const [you] = screen.getByTestId('gap-you').queryAll((e) => e.type === 'RNSVGCircle');
    expect(you.props.cx).toBeCloseTo((3000 / LENGTH) * 300);
    expect(screen.getByTestId('gap-climb-0')).toBeTruthy();
    expect(screen.getByText('+10 s')).toBeTruthy();
    expect(screen.getByText('Ahead (+) or behind (−) where this run ended.')).toBeTruthy();
  });

  it('a recording has no verdict, no graph and nothing to compare', async () => {
    await report(race({ raced: 0, series: ghostSeries(0), run: { id: 'ref', mode: 'record' } }));
    expect(screen.getByText('FINISH TIME')).toBeTruthy();
    expect(screen.queryByText('Dead heat')).toBeNull();
    expect(screen.queryByLabelText(/your ghost/)).toBeNull();
    expect(screen.queryByText('COMPARED WITH')).toBeNull();
  });

  it.each([[[]], [[{ d: 0, advantage: 0 }]]])('an older summary without a series still has its verdict: %j', async (series) => {
    await report(race({ ghost: 14, series }));
    expect(screen.getByText('You beat your ghost by 0:14')).toBeTruthy();
    expect(graph()).toBeNull();
    expect(screen.queryByLabelText(/furthest ahead/i)).toBeNull();
  });

  it('colours the map only when there is a race to show', async () => {
    await report(race({ ghost: 14 }));
    expect(screen.getByText(/coloured line/)).toBeTruthy();
    expect(screen.getByText('Ahead')).toBeTruthy();
    await report(race({ ghost: 14, series: [] }));
    expect(screen.queryByText(/coloured line/)).toBeNull();
    expect(screen.queryByText('Ahead')).toBeNull();
  });

  it('colours the map only as far as an unfinished run got', async () => {
    const points = [{ d: 0, advantage: -7 }, { d: 3000, advantage: -7 }];
    await report(race({ ghost: -7, completed: false, series: points }));
    // the rest of the route is there, but thinner and not as a level race
    const [rest, ran] = mockLines;
    expect(mockLines).toHaveLength(2);
    expect(rest).toMatchObject({ color: tertiaryLabel, width: 3 });
    expect(ran).toMatchObject({ color: behind, width: 5 });
    expect(ran.coordinates.at(-1)!.latitude).toBeCloseTo(START.lat + 3000 / 111_320, 6);
    expect(rest.coordinates[0]).toEqual(ran.coordinates.at(-1));
    expect(rest.coordinates.at(-1)!.latitude).toBeCloseTo(START.lat + LENGTH / 111_320, 6);
    expect(screen.getByText('Not run')).toBeTruthy();
    expect(screen.getByText(/ahead or behind, up to where you stopped\.$/)).toBeTruthy();
    // a series can end just short of a route that was finished
    await report(race({ ghost: -7, series: points }));
    expect(mockLines.map((l) => l.color)).toEqual([behind]);
    expect(screen.queryByText('Not run')).toBeNull();
  });

  it('cuts the map where the run stopped, between two route points', async () => {
    await report(race({ ghost: 0, completed: false, series: [{ d: 0, advantage: 0 }, { d: 2500, advantage: 0 }] }));
    const [rest, ran] = mockLines;
    expect(ran.color).toBe(secondaryLabel);
    expect(ran.coordinates.at(-1)!.latitude).toBeCloseTo(START.lat + 2500 / 111_320, 6);
    expect(rest.coordinates).toHaveLength(4);
  });

  it('holds the graph’s place while the route loads', async () => {
    await render(<RunReport run={race({ ghost: 14 })} route={undefined} />);
    expect(screen.getByText('You beat your ghost by 0:14')).toBeTruthy();
    expect(graph()).toBeNull();
    expect(graphSpace()).toHaveLength(1);
  });

  it('leaves no hole when the route no longer exists', async () => {
    await render(<RunReport run={race({ ghost: 14 })} route={null} />);
    expect(screen.getByText('You beat your ghost by 0:14')).toBeTruthy();
    expect(graphSpace()).toHaveLength(0);
    expect(screen.queryByText('MAP')).toBeNull();
  });

  it('says the badges aloud too', async () => {
    await report(race({ ghost: 14, previousBestSec: 1480, run: { source: 'simulated', isSample: true } }));
    expect(screen.getByLabelText(/^Finish time 24:16, .*, New Route Best, Simulated, Sample$/)).toBeTruthy();
    expect(colorOf('NEW ROUTE BEST')).toBe(aheadText);
    expect(colorOf('SIMULATED')).toBe(secondaryLabel); // a label, not a warning
  });

  it('a simulated run never sets a route best', async () => {
    await report(race({ ghost: 14, previousBestSec: 1480, run: { source: 'simulated' } }));
    expect(screen.getByText('SIMULATED')).toBeTruthy();
    expect(screen.queryByText('NEW ROUTE BEST')).toBeNull();
  });

  it('copes without a summary', async () => {
    await report({ ...race({ ghost: 14 }), summary: null });
    expect(screen.toJSON()).toBeNull();
  });
});

describe('RunReport: Compared With', () => {
  it('with a target, compares with the run it came from and not with the ghost again', async () => {
    await report(race({ ghost: 14, raced: 46, previousBestSec: 1480 }));
    expect(screen.getByLabelText('Reference Run, 25:02, +00:46')).toBeTruthy();
    expect(screen.getByLabelText('Your Previous Best, 24:40, +00:24')).toBeTruthy();
    expect(screen.queryByText(/ghost target/i)).toBeNull();
  });

  it('colours each gap by its side, and says what the signs mean', async () => {
    await report(race({ ghost: 14, raced: 46, previousBestSec: 1442 }));
    expect(colorOf('+00:46')).toBe(aheadText);
    expect(colorOf('−00:14')).toBe(behindText);
    expect(screen.getByText('Ahead (+) or behind (−) at the finish.')).toBeTruthy();
    await report(race({ ghost: 14, raced: 46, previousBestSec: 1456.2 }));
    expect(colorOf('00:00')).toBe(secondaryLabel);
  });

  it('each gap is the difference between the two times shown', async () => {
    // 24:16.4 against 25:02.6 is 46.2 s, but 25:03 − 24:16 is 47; against 24:40.6 it is 24.2, shown 24:41
    mockStored = [race({ finishSec: 1502.6, run: { id: 'ref', mode: 'record' } })];
    await report(race({ ghost: 13.6, raced: 46.2, finishSec: 1456.4, previousBestSec: 1480.6 }));
    expect(screen.getByText('24:16')).toBeTruthy();
    expect(screen.getByLabelText('Reference Run, 25:03, +00:47')).toBeTruthy();
    expect(screen.getByLabelText('Your Previous Best, 24:41, +00:25')).toBeTruthy();
  });

  it('without a target the verdict has said it all', async () => {
    await report(race({ raced: 46 }));
    expect(screen.queryByText('COMPARED WITH')).toBeNull();
  });

  it('racing your best run, the best is not listed again', async () => {
    await report(race({ raced: 46, previousBestSec: 1502, config: { opponent: 'best' } }));
    expect(screen.queryByText('COMPARED WITH')).toBeNull();
    // with a target, the run and the previous best are the same 25:02
    await report(race({ ghost: 14, raced: 46, previousBestSec: 1502, config: { opponent: 'best' } }));
    expect(screen.getByLabelText('Your Previous Best, 25:02, +00:46')).toBeTruthy();
    expect(screen.queryByText('Your Best Run')).toBeNull();
  });

  it('an unfinished run lists the ghost too, as no verdict did', async () => {
    await report(race({ ghost: -7, raced: 18, completed: false }));
    expect(screen.getByLabelText('Your Ghost, Target 24:30, −00:07')).toBeTruthy();
    expect(screen.getByLabelText('Reference Run, 25:02, +00:18')).toBeTruthy();
    await report(race({ raced: 18, completed: false }));
    expect(screen.getByLabelText('Your Ghost, 25:02 reference run, +00:18')).toBeTruthy();
    expect(screen.queryByText('Reference Run')).toBeNull();
  });
});

describe('RunReport: Splits', () => {
  const split = (index: number, splitDiff: number, cumulativeDiff: number): SplitResult => ({
    index, d: (index + 1) * 500, targetElapsed: 0, targetSplit: 141, referenceElapsed: 0, actualElapsed: 0, actualSplit: 141 - splitDiff, splitDiff, cumulativeDiff,
  });

  it('colours the overall gap by its own sign, not by the split', async () => {
    await report(race({ ghost: 14, splits: [split(0, 5, -5), split(1, -2, 4), split(2, -4, 0.2)] }));
    expect(colorOf('−00:05')).toBe(behindText);
    expect(colorOf('+00:04')).toBe(aheadText);
    expect(colorOf('00:00')).toBe(secondaryLabel);
  });

  it('calls what you race the ghost, with or without a target', async () => {
    await report(race({ raced: 14, splits: [split(0, 5, 5)] }));
    expect(screen.getByText('GHOST')).toBeTruthy();
    expect(screen.queryByText('TARGET')).toBeNull();
    expect(screen.getByLabelText('500 m: split 2:16, ghost 2:21, +00:05 overall')).toBeTruthy();
  });

  it('a recording lists its own splits only: it was measured against itself', async () => {
    await report(race({ raced: 0, splits: [split(0, 0, 0)], run: { id: 'ref', mode: 'record' } }));
    expect(screen.getByLabelText('500 m: split 2:21')).toBeTruthy();
    expect(screen.queryByText('OVERALL')).toBeNull();
  });
});

describe('RunReport: Hills', () => {
  it('breaks lines between facts, never between “Best” and its time', async () => {
    await report(race({ ghost: 14, climbs: [{ index: 0, startD: 800, endD: 1400, sec: 99, topSec: 400, bestSec: 93, isBest: false }] }));
    expect(screen.getByText('600 m · 30 m up · Best 1:33').props.children).toBe('600\u00a0m\u00a0· 30\u00a0m\u00a0up\u00a0· Best\u00a01:33');
  });
});

describe('RunReport: Best Efforts', () => {
  it('leaves out the pace of the 1 km effort, which is its time', async () => {
    const run = race({ ghost: 14 });
    run.summary!.bestEfforts = [{ distance: 1000, sec: 266.6 }, { distance: 5000, sec: 1456 }];
    await report(run);
    // 4:26.6 would read 4:26 at 4:27 /km
    expect(screen.getByLabelText('1 km, Personal record, 4:26')).toBeTruthy();
    expect(screen.getByLabelText('5 km, 4:51 /km · Personal record, 24:16')).toBeTruthy();
  });
});
