import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import LiveRun from '@/app/live';
import { topMetricSize } from '@/features/run/MetricCell';
import { gapTrail, statusOf, type LiveSnapshot } from '@/core';
import { runController } from '@/state/controller-instance';
import type { ControllerState } from '@/state/run-controller';
import { palettes } from '@/ui/theme';

type RouteLive = NonNullable<LiveSnapshot['route']>;

const mockState: { run?: ControllerState } = {};
const mockSettings = { runScreenAlwaysDark: true };
jest.mock('@/state/use-run', () => ({ useRun: () => mockState.run }));
jest.mock('@/state/controller-instance', () => ({ runController: { setPrimary: jest.fn(), pause: jest.fn(), resume: jest.fn() } }));
jest.mock('@/state/data-store', () => ({ useSettings: () => [mockSettings] }));
jest.mock('@/services/feedback', () => ({ feedbackService: {} }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), dismissAll: jest.fn() }, Stack: { Screen: () => null } }));

const reading = (advantage: number) => ({ advantage, status: statusOf(advantage) });

const onRoute: RouteLive = {
  match: 'onRoute',
  progress: 3720,
  length: 5130,
  remaining: 1410,
  offset: 2,
  finishedSec: null,
  previousBestSec: null,
  reliable: true,
  baseline: reading(-4),
  ghost: { ...reading(12), targetFinishSec: 1498 },
  primary: 'ghost',
  nextCheckpoint: { d: 4000, targetSplit: 140, distanceTo: 276 } as RouteLive['nextCheckpoint'],
  lastSplit: null,
  required: { status: 'ok', secPerKm: 300 } as RouteLive['required'],
  projectedFinishSec: 1468,
  upcomingClimb: null,
  lastClimb: null,
};

/** A route run 12 s ahead of its ghost; `route: null` is a recording. */
function live(o: { run?: Partial<ControllerState>; snap?: Partial<LiveSnapshot>; route?: Partial<RouteLive> | null } = {}) {
  mockState.run = {
    status: 'active',
    runId: 'now',
    mode: o.route === null ? 'record' : 'route',
    routeId: 'loop',
    routeName: 'Riverside Loop',
    source: 'gps',
    tracking: 'background',
    hasBaselineAndGhost: true,
    trail: o.route === null ? null : gapTrail([{ d: 0, advantage: 0 }, { d: 3720, advantage: 12 }]),
    gapScale: 20,
    lastPass: null,
    referenceFinishSec: 1538,
    targetFinishSec: 1498,
    opponent: 'reference',
    friend: null,
    snapshot: {
      phase: 'running',
      mode: o.route === null ? 'record' : 'route',
      startedAt: 0,
      runSec: 1075,
      movingSec: 1070,
      wallSec: 1075,
      autoPaused: false,
      distance: 3724,
      paceSecPerKm: 275,
      avgPaceSecPerKm: 289,
      lastKm: null,
      gps: { quality: 'good', accuracy: 4, lastFixAgeSec: 0 },
      route: o.route === null ? null : { ...onRoute, ...o.route },
      ...o.snap,
    },
    ...o.run,
  };
  return render(<LiveRun />);
}

const RECORDING = { routeName: 'New route', opponent: null, targetFinishSec: null, referenceFinishSec: null } as const;

const styleOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style);
const sizeOf = (text: string) => styleOf(text).fontSize;

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings.runScreenAlwaysDark = true;
});

describe('the run screen', () => {
  it('shows the gap, the metrics, the state of GPS and route, and the projected finish', async () => {
    await live();
    for (const text of ['Riverside Loop', 'GPS', 'ON ROUTE', '+00:12', 'AHEAD OF GHOST', 'Ghost · target 24:58', 'Projected finish 24:28 (estimate)']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    for (const name of ['Pace 4:35 /km', 'Time 17:55', 'Remaining 1.41 km', 'Distance 3.72 km', 'Required 5:00 /km', 'Next split target 2:20, in 276 m']) {
      expect(screen.getByLabelText(name)).toBeTruthy();
    }
  });

  it('labels a simulated run, one tracked only on screen, and a race against another run', async () => {
    await live({ run: { source: 'simulated', tracking: 'simulated', opponent: 'best' } });
    expect(screen.getByText('SIMULATED')).toBeTruthy();
    expect(screen.getByText('VS BEST RUN')).toBeTruthy();
    expect(screen.queryByText('KEEP APP OPEN')).toBeNull();
    await screen.unmount();
    await live({ run: { tracking: 'foreground' } });
    expect(screen.getByText('KEEP APP OPEN')).toBeTruthy();
    expect(screen.queryByText('SIMULATED')).toBeNull();
  });

  it('without a target: the raced run is the ghost, with an estimated finish', async () => {
    await live({ run: { targetFinishSec: null, opponent: 'latest' }, route: { ghost: null, primary: 'baseline' } });
    expect(screen.getByText('BEHIND GHOST')).toBeTruthy();
    expect(screen.getByText('Ghost · your 25:38 last run')).toBeTruthy();
    expect(screen.getByLabelText('Est. Finish 24:28')).toBeTruthy();
  });

  it('off route: says so, and the comparison can still be switched', async () => {
    await live({ route: { match: 'offRoute', reliable: false } });
    expect(screen.getByText('OFF ROUTE')).toBeTruthy();
    expect(screen.getByText('Off route · comparison paused')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Ghost · target 24:58' }));
    expect(runController.setPrimary).toHaveBeenCalledWith('baseline');
  });

  it('switches back from the reference to the ghost', async () => {
    await live({ route: { primary: 'baseline' } });
    expect(screen.getByText('BEHIND REFERENCE')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Reference · 25:38' }));
    expect(runController.setPrimary).toHaveBeenCalledWith('ghost');
  });

  it('before the first reading: the way to the start, and the ghost you will race', async () => {
    await live({
      run: { trail: gapTrail([]) },
      route: { match: 'acquiring', reliable: false, ghost: null, baseline: null, progress: 0 },
    });
    for (const text of ['Head to the route start', 'HEAD TO START', 'Ghost · target 24:58']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ghost/ })).toBeNull();
  });

  it.each([
    ['GPS signal lost', 'SIGNAL LOST', { match: 'lost' }, 'good'],
    ['GPS signal lost', 'NO GPS', { match: 'onRoute' }, 'none'],
    ['Weak GPS · readings may jump', 'WEAK GPS', { match: 'onRoute' }, 'poor'],
    ['Waiting for GPS', 'GPS', { match: 'onRoute' }, 'fair'],
  ] as const)('an unreliable reading: "%s", with the chip %s', async (reason, chip, route, quality) => {
    await live({ route: { ...route, reliable: false }, snap: { gps: { quality, accuracy: 40, lastFixAgeSec: 0 } } });
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.getByText(chip)).toBeTruthy();
  });

  it('says when you have just passed your ghost', async () => {
    await live({ run: { lastPass: { side: 'ahead', runSec: 1074 } } });
    expect(screen.getByText('PASSED YOUR GHOST')).toBeTruthy();
    await screen.unmount();
    await live({ run: { lastPass: { side: 'ahead', runSec: 1000 } } });
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
  });

  it('labels the graph with the scale of the run', async () => {
    await live({ run: { gapScale: 60 } });
    expect(screen.getByText('+1 min')).toBeTruthy();
    expect(screen.getByText('−1 min')).toBeTruthy();
    expect(screen.getByLabelText('Gap to your ghost').props.accessibilityValue).toMatchObject({ min: -60, max: 60 });
  });

  it.each([
    ['missed', 'MISSED'],
    ['atRisk', 'AT RISK'],
    ['unavailable', '—'],
  ] as const)('a required pace that is %s reads %s, without a unit', async (status, text) => {
    await live({ route: { required: { status } as RouteLive['required'] } });
    expect(screen.getByLabelText(`Required ${text}`)).toBeTruthy();
  });

  it('a pace of 10:00 or slower leaves out its unit, so its digits keep their size', async () => {
    const unit = () => within(screen.getByLabelText(/^Pace /)).queryByText('/km');
    await live({ snap: { paceSecPerKm: 599.4 } });
    expect(screen.getByLabelText('Pace 9:59 /km')).toBeTruthy();
    expect(unit()).toBeTruthy();
    await screen.unmount();
    await live({ snap: { paceSecPerKm: 599.6 } });
    expect(screen.getByLabelText('Pace 10:00 /km')).toBeTruthy();
    expect(unit()).toBeNull();
    await screen.unmount();
    // a recording has the room
    await live({ route: null, run: RECORDING, snap: { paceSecPerKm: 700 } });
    expect(screen.getByLabelText('Pace 11:40 /km')).toBeTruthy();
    expect(unit()).toBeTruthy();
  });

  it.each([
    ['a race', {}],
    ['a recording', { route: null, run: RECORDING }],
  ])('%s without a pace shows a quiet dash', async (_, o) => {
    await live({ ...o, snap: { phase: 'paused', paceSecPerKm: null, avgPaceSecPerKm: null } });
    const pace = within(screen.getByLabelText('Pace —'));
    expect(StyleSheet.flatten(pace.getByText('—').props.style)).toMatchObject({ color: palettes.dark.secondaryLabel });
    expect(pace.queryByText('/km')).toBeNull();
    expect(screen.queryByText('–:––')).toBeNull();
  });

  it('follows the system instead of staying dark when Dark Run Screen is off', async () => {
    await live();
    expect(styleOf('Riverside Loop')).toMatchObject({ color: palettes.dark.label });
    await screen.unmount();
    mockSettings.runScreenAlwaysDark = false;
    await live();
    expect(styleOf('Riverside Loop')).toMatchObject({ color: palettes.light.label });
  });

  it('small coloured text takes the darker tones, for light mode', async () => {
    mockSettings.runScreenAlwaysDark = false;
    const { aheadText, behindText } = palettes.light;
    await live({ run: { source: 'simulated' }, route: { match: 'offRoute', reliable: false, required: { status: 'atRisk' } as RouteLive['required'] } });
    for (const text of ['OFF ROUTE', 'SIMULATED', 'AT RISK', 'Off route · comparison paused']) expect(styleOf(text)).toMatchObject({ color: behindText });
    await screen.unmount();
    const lastClimb = { climb: { startD: 3000, endD: 3400, gain: 17 }, topSec: 1060, sec: 78, bestSec: 81, isBest: true } as unknown as RouteLive['lastClimb'];
    await live({ route: { lastClimb } });
    expect(styleOf('BEST ON THIS HILL · 1:18 · +00:03')).toMatchObject({ color: aheadText });
    await screen.unmount();
    await live({ route: null, run: RECORDING });
    expect(styleOf('RECORDING NEW ROUTE')).toMatchObject({ color: aheadText });
  });

  it('the top metrics share one size, a step smaller from an hour on', async () => {
    await live();
    const size = sizeOf('17:55');
    expect([sizeOf('4:35'), sizeOf('1.41')]).toEqual([size, size]);
    await screen.unmount();
    await live({ snap: { runSec: 5955 } });
    const smaller = sizeOf('1:39:15');
    expect(smaller).toBeLessThan(size!);
    expect([sizeOf('4:35'), sizeOf('1.41')]).toEqual([smaller, smaller]);
  });

  it('sizes the top metrics to the width of the phone', () => {
    const widths = [375, 390, 402, 430, 440];
    expect(widths.map((w) => topMetricSize(w, 1075))).toEqual([31, 33, 34, 36, 36]);
    expect(widths.map((w) => topMetricSize(w, 3600))).toEqual([27, 29, 30, 31, 31]);
  });

  it('shows a hill ahead, then its result for 20 s of run time', async () => {
    const climb = { startD: 3800, endD: 4000, gain: 17 };
    await live({ route: { upcomingClimb: { climb, distanceTo: 76, bestSec: 97 } as RouteLive['upcomingClimb'] } });
    expect(screen.getByText('HILL AHEAD · 76 m · ↑17 m · BEST 1:37')).toBeTruthy();
    await screen.unmount();
    const lastClimb = { climb, topSec: 1060, sec: 78, bestSec: 81, isBest: true } as unknown as RouteLive['lastClimb'];
    await live({ route: { lastClimb } });
    expect(screen.getByText('BEST ON THIS HILL · 1:18 · +00:03')).toBeTruthy();
    await screen.unmount();
    await live({ route: { lastClimb }, snap: { runSec: 1081 } });
    expect(screen.queryByText(/BEST ON THIS HILL/)).toBeNull();
  });

  it('paused: marked on the graph, with Resume', async () => {
    await live({ snap: { phase: 'paused' } });
    expect(screen.getByText('PAUSED')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Resume' }));
    expect(runController.resume).toHaveBeenCalled();
    await screen.unmount();
    await live({ snap: { autoPaused: true } });
    expect(screen.getByText('AUTO-PAUSED')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  });

  it('a recording leads with the clock and its promise', async () => {
    await live({ route: null, run: RECORDING });
    for (const text of ['17:55', 'RECORDING NEW ROUTE', 'This run becomes your ghost.']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText('Distance 3.72 km')).toBeTruthy();
    expect(screen.getByLabelText('Moving 17:50')).toBeTruthy();
    expect(screen.queryByTestId('gap-graph')).toBeNull();
    expect(screen.getByTestId('ghost-shape', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText('PAUSED')).toBeNull();
    // the clock shrinks to fit only inside a box as wide as the screen
    expect(StyleSheet.flatten(screen.getByLabelText(/^Run time 17:55/).props.style)).toMatchObject({ alignSelf: 'stretch' });
  });

  it('a recording marks a pause, and its numbers follow the text size', async () => {
    await live({ route: null, run: RECORDING, snap: { phase: 'paused' } });
    expect(screen.getByText('PAUSED')).toBeTruthy();
    for (const text of ['4:35', '3.72', '4:49', '17:50']) expect(screen.getByText(text).props.maxFontSizeMultiplier).toBe(1.3);
    await screen.unmount();
    // a race's three columns are full
    await live();
    for (const text of ['4:35', '17:55', '1.41']) expect(screen.getByText(text).props.maxFontSizeMultiplier).toBe(1);
  });
});
