import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';

import type { GapPoint, RunSummary } from '@/core';
import type { RunRecord } from '@/data';
import { palettes } from '@/ui/theme';

import { AnywhereCard, RaceCard, RecordCard, ghostFooter } from '../RaceCard';

const SERIES: GapPoint[] = [0, -4, -9, 6, 14].map((advantage, i) => ({ d: i * 1200, advantage }));
const RACED_AT = new Date(2026, 9, 30, 6, 48).getTime();
const RACED_DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(RACED_AT);

interface RunOptions { margin?: number | null; at?: number; source?: 'gps' | 'simulated'; sample?: boolean; mode?: 'record' | 'route'; completed?: boolean; series?: GapPoint[] }

function run(id: string, o: RunOptions = {}): RunRecord {
  const route = {
    completed: o.completed ?? true,
    baselineFinalAdvantage: null,
    ghostFinalAdvantage: o.margin ?? null,
    baselineSeries: [],
    ghostSeries: o.series ?? SERIES,
  };
  return {
    id,
    mode: o.mode ?? 'route',
    source: o.source ?? 'gps',
    isSample: o.sample ?? false,
    startedAt: o.at ?? 0,
    finishSec: 1538,
    summary: { route } as unknown as RunSummary,
  } as RunRecord;
}

type CardProps = Parameters<typeof RaceCard>[0];
const route = { name: 'Riverside Loop', elevationGain: 54.3, geometry: { length: 5140 } } as CardProps['route'];
const recording = run('recording', { mode: 'record', margin: 0, at: RACED_AT });

async function card(p: Partial<CardProps> = {}) {
  const onRoute = jest.fn();
  const onRaced = jest.fn();
  await render(
    <RaceCard route={route} ghostSec={1498} hasTarget opponent="reference" raced={recording} runs={[recording]} onRoute={onRoute} onRaced={onRaced} {...p} />,
  );
  return { onRoute, onRaced };
}

describe('RaceCard', () => {
  it('shows the route, the ghost’s time and the run being raced', async () => {
    await card();
    expect(screen.getByText('Riverside Loop')).toBeTruthy();
    expect(screen.getByText('5.14 km · ↑ 54 m')).toBeTruthy();
    expect(screen.getByText('24:58')).toBeTruthy();
    expect(screen.getByText('Ghost · target')).toBeTruthy();
    expect(screen.getByText('Racing')).toBeTruthy();
    expect(screen.getByText(`Reference 25:38 · ${RACED_DAY}`)).toBeTruthy();
  });

  it('leaves out an unknown climb', async () => {
    await card({ route: { ...route, elevationGain: null } });
    expect(screen.getByText('5.14 km')).toBeTruthy();
  });

  it('without a target, the ghost is the raced run itself', async () => {
    await card({ ghostSec: 1538, hasTarget: false });
    expect(screen.getByText('25:38')).toBeTruthy();
    expect(screen.getByText('Ghost · your reference run')).toBeTruthy();
  });

  it('names the best or last run when that is the one raced', async () => {
    await card({ ghostSec: 1538, hasTarget: false, opponent: 'best' });
    expect(screen.getByText('Ghost · your best run')).toBeTruthy();
    expect(screen.getByText(`Best Run 25:38 · ${RACED_DAY}`)).toBeTruthy();
    await card({ ghostSec: 1538, hasTarget: false, opponent: 'latest' });
    expect(screen.getByText('Ghost · your last run')).toBeTruthy();
  });

  it('the header and the Racing row are separate buttons with their own spoken labels', async () => {
    const { onRoute, onRaced } = await card();
    const header = screen.getByRole('button', { name: 'Riverside Loop, 5.14 km, 54 m climb' });
    const racing = screen.getByRole('button', { name: `Racing your reference, 25:38, ${RACED_DAY}` });
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(within(header).queryByText('Racing')).toBeNull();
    for (const b of [header, racing]) expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(44);
    await fireEvent.press(header);
    expect(onRoute).toHaveBeenCalledTimes(1);
    expect(onRaced).not.toHaveBeenCalled();
    await fireEvent.press(racing);
    expect(onRaced).toHaveBeenCalledTimes(1);
    expect(onRoute).toHaveBeenCalledTimes(1);
  });

  it('speaks the ghost’s time as one element', async () => {
    await card();
    expect(screen.getByLabelText('Your ghost: 24:58, target')).toBeTruthy();
  });

  it('shows the last race: its graph and who won', async () => {
    await card({ runs: [recording, run('older', { margin: -5, at: 1 }), run('newer', { margin: 14, at: 2 })] });
    expect(screen.getByText('Last race: you won by 0:14')).toBeTruthy();
    expect(screen.getByLabelText('The gap to your ghost in your last race. Furthest ahead 14 seconds, furthest behind 9 seconds.')).toBeTruthy();
    expect(screen.queryByText('SIMULATED')).toBeNull();
    expect(screen.queryByText(/No races yet/)).toBeNull();
  });

  it('a lost race and a dead heat', async () => {
    await card({ runs: [run('lost', { margin: -5 })] });
    expect(screen.getByText('Last race: the ghost won by 0:05')).toBeTruthy();
    await card({ runs: [run('tie', { margin: 0.2 })] });
    expect(screen.getByText('Last race: dead heat')).toBeTruthy();
  });

  it('labels a simulated last race, and a sample one', async () => {
    await card({ runs: [run('sim', { margin: -5, source: 'simulated' })] });
    expect(screen.getByText('SIMULATED')).toBeTruthy();
    expect(screen.getByLabelText('Last race: the ghost won by 0:05, simulated')).toBeTruthy();
    await card({ runs: [run('sample', { margin: 5, source: 'simulated', sample: true })] });
    expect(screen.getByText('SAMPLE')).toBeTruthy();
    expect(screen.queryByText('SIMULATED')).toBeNull();
  });

  it('a result without a series shows no graph', async () => {
    await card({ runs: [run('old', { margin: 5, series: [] })] });
    expect(screen.getByText('Last race: you won by 0:05')).toBeTruthy();
    expect(screen.queryByRole('image')).toBeNull();
  });

  it('says where to start when there’s no race yet, but not while the runs load', async () => {
    const NO_RACES = 'No races yet: your first run against it starts here.';
    await card({ runs: [recording, run('dnf', { margin: 3, completed: false })] });
    expect(screen.getByText(NO_RACES)).toBeTruthy();
    expect(screen.queryByRole('image')).toBeNull();
    await card({ runs: undefined });
    expect(screen.queryByText(NO_RACES)).toBeNull();
  });

  it('holds together while the raced run loads', async () => {
    await card({ raced: null, ghostSec: null });
    expect(screen.getByText('–:––')).toBeTruthy();
    expect(screen.getByText('Reference')).toBeTruthy();
  });
});

const styleOf = (e: { props: Record<string, any> }) => StyleSheet.flatten(e.props.style);

describe('the last race', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const series = (...advantages: number[]): GapPoint[] => advantages.map((advantage, i) => ({ d: i * 1200, advantage }));
  const layout = () => fireEvent(screen.getByRole('image'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 64 } } });
  /** How far the graph's box is pulled in above and below (pt). */
  const pulledIn = () => {
    const { marginTop, marginBottom } = styleOf(screen.getByRole('image').parent!);
    return { top: -marginTop!, bottom: -marginBottom! };
  };

  it('shows a win in the ahead colour, a loss in the behind colour and a dead heat in neither', async () => {
    await card({ runs: [run('won', { margin: 14 })] });
    expect(styleOf(screen.getByText('you won by 0:14')).color).toBe(palettes.light.aheadText);
    await card({ runs: [run('lost', { margin: -5 })] });
    expect(styleOf(screen.getByText('the ghost won by 0:05')).color).toBe(palettes.light.behindText);
    await card({ runs: [run('tie', { margin: 0.2 })] });
    expect(styleOf(screen.getByText('dead heat')).color).toBe(palettes.light.label);
  });

  it('keeps red for behind: the badge beside a simulated win is grey', async () => {
    await card({ runs: [run('sim', { margin: 5, source: 'simulated' })] });
    expect(styleOf(screen.getByText('SIMULATED')).color).toBe(palettes.light.secondaryLabel);
  });

  it('draws the graph 64 pt tall over the route’s length, in from the left once per race', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    const props = { route, ghostSec: 1498, hasTarget: true, opponent: 'reference', raced: recording, onRoute: jest.fn(), onRaced: jest.fn() } as const;
    const older = run('older', { margin: 14, at: 1 });
    await render(<RaceCard {...props} runs={[older]} />);
    await layout();
    expect(styleOf(screen.getByRole('image')).height).toBe(64);
    expect(screen.getByTestId('gap-reveal')).toBeTruthy();
    expect(timing).toHaveBeenCalledTimes(1);
    // the last point is 4.8 km into the 5.14 km route, between insets of 2 pt
    const ends = screen.getByTestId('gap-line').props.d.match(/([\d.]+) [\d.]+$/);
    expect(Number(ends[1])).toBeCloseTo(2 + (4800 / 5140) * 316, 1);
    await screen.rerender(<RaceCard {...props} runs={[older, run('newer', { margin: 3, at: 2 })]} />);
    await layout();
    expect(timing).toHaveBeenCalledTimes(2);
  });

  it('closes up the side of the graph the race never used', async () => {
    await card({ runs: [run('ahead', { margin: 20, series: series(0, 8, 20) })] });
    expect(pulledIn()).toEqual({ top: 0, bottom: 24 });
    await card({ runs: [run('behind', { margin: -20, series: series(0, -8, -20) })] });
    expect(pulledIn()).toEqual({ top: 24, bottom: 0 });
    await card({ runs: [run('both', { margin: 20, series: series(0, -15, 20) })] });
    expect(pulledIn()).toEqual({ top: 0, bottom: 0 });
  });

  it('never pulls in over a gap beyond the largest scale', async () => {
    // the graph stops at 600 s, so 450 s behind fills three quarters of its side
    await card({ runs: [run('far', { margin: 2400, series: series(0, -450, 2400) })] });
    expect(pulledIn()).toEqual({ top: 0, bottom: 0 });
  });

  it('says a race that stayed level was level', async () => {
    await card({ runs: [run('level', { margin: 0.3, series: series(0, 0.15, -0.2, 0.3) })] });
    expect(screen.getByLabelText('The gap to your ghost in your last race. Level all the way.')).toBeTruthy();
    expect(screen.getByText('Last race: dead heat')).toBeTruthy();
  });
});

describe('RaceCard with a friend’s ghost', () => {
  const SAM = { ghostId: 'g-sam', name: 'Sam', startedAt: RACED_AT, simulated: false, isSample: false };
  /** One of your races against Sam's ghost, or against another friend's. */
  const vs = (id: string, ghostId: string, margin: number, at: number) =>
    ({ ...run(id, { margin, at }), config: { friend: { ghostId, name: 'Sam' } } }) as unknown as RunRecord;

  it('is Sam’s ghost: his time, his name, and the Racing row opens his ghost', async () => {
    const { onRaced } = await card({ friend: SAM, ghostSec: 1438, hasTarget: false, raced: null, runs: [] });
    expect(screen.getByText('23:58')).toBeTruthy();
    expect(screen.getByText(`Sam’s ghost · ${RACED_DAY}`)).toBeTruthy();
    expect(screen.getByLabelText(`Sam’s ghost: 23:58, ${RACED_DAY}`)).toBeTruthy();
    expect(screen.getByText(`Sam · 23:58 · ${RACED_DAY}`)).toBeTruthy();
    expect(screen.getByText('No races against Sam yet.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: `Racing Sam’s ghost, 23:58, ${RACED_DAY}` }));
    expect(onRaced).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Ghost · /)).toBeNull();
  });

  it('shows only the last race against Sam’s ghost, in his name', async () => {
    const runs = [run('own', { margin: 30, at: 9 }), vs('vs-sam', 'g-sam', 12, 2), vs('vs-alex', 'g-alex', -40, 5)];
    await card({ friend: SAM, ghostSec: 1438, hasTarget: false, runs });
    expect(screen.getByText('Last race: you beat Sam by 0:12')).toBeTruthy();
    expect(screen.getByLabelText(/^The gap to Sam in your last race\./)).toBeTruthy();
    await card({ friend: SAM, ghostSec: 1438, hasTarget: false, runs: [vs('lost', 'g-sam', -6, 2)] });
    expect(screen.getByText('Last race: Sam won by 0:06')).toBeTruthy();
    expect(styleOf(screen.getByText('Sam won by 0:06')).color).toBe(palettes.light.behindText);
  });

  it('with your own ghost chosen, the last race leaves races against friends out', async () => {
    await card({ runs: [run('own', { margin: 5, at: 1 }), vs('vs-sam', 'g-sam', -12, 2)] });
    expect(screen.getByText('Last race: you won by 0:05')).toBeTruthy();
  });

  it('labels a simulated ghost and a sample one', async () => {
    await card({ friend: { ...SAM, simulated: true }, ghostSec: 1438, hasTarget: false, runs: [] });
    expect(screen.getByText('SIMULATED')).toBeTruthy();
    await card({ friend: { ...SAM, simulated: true, isSample: true }, ghostSec: 1438, hasTarget: false, runs: [] });
    expect(screen.getByText('SAMPLE')).toBeTruthy();
  });
});

describe('AnywhereCard', () => {
  const ghost = { name: 'Sam', distance: 5140, finishSec: 1438, startedAt: RACED_AT, simulated: false, isSample: false };

  it('says how the race works, and where it ends', async () => {
    const onRaced = jest.fn();
    await render(<AnywhereCard ghost={ghost} onRaced={onRaced} />);
    expect(screen.getByText('Anywhere')).toBeTruthy();
    expect(screen.getByText('5.14 km · any streets')).toBeTruthy();
    expect(screen.getByText('23:58')).toBeTruthy();
    expect(screen.getByText(`Sam’s ghost · ${RACED_DAY}`)).toBeTruthy();
    expect(screen.getByText('Run anywhere. You race Sam’s time at each distance, and the race ends at 5.14 km.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: `Racing Sam’s ghost, 23:58, ${RACED_DAY}` }));
    expect(onRaced).toHaveBeenCalledTimes(1);
  });

  it('labels a simulated ghost', async () => {
    await render(<AnywhereCard ghost={{ ...ghost, simulated: true }} onRaced={jest.fn()} />);
    expect(screen.getByText('SIMULATED')).toBeTruthy();
  });
});

describe('RecordCard', () => {
  it('asks for the first route', async () => {
    await render(<RecordCard first />);
    expect(screen.getByText('Record your first route')).toBeTruthy();
    expect(screen.getByText('Run any route once. That run becomes your ghost, and every run after races it.')).toBeTruthy();
  });

  it('doesn’t call a later route the first', async () => {
    await render(<RecordCard first={false} />);
    expect(screen.getByText('Record a new route')).toBeTruthy();
    expect(screen.queryByText(/first/)).toBeNull();
  });
});

describe('ghostFooter', () => {
  const base = { refSec: 1538, targetSec: 1498, negativeSplitPercent: 0, opponent: 'reference', raceTarget: true } as const;

  it('says how your ghost runs the raced run', () => {
    expect(ghostFooter(base)).toBe('Your ghost is your reference run, 0:40 faster.');
    expect(ghostFooter({ ...base, targetSec: 1603, opponent: 'best' })).toBe('Your ghost is your best run, 1:05 slower.');
    expect(ghostFooter({ ...base, negativeSplitPercent: 2 })).toBe(
      'Your ghost is your reference run, 0:40 faster, starting slower and finishing faster (2% negative split).',
    );
    expect(ghostFooter({ ...base, targetSec: 1538 })).toBe('Your ghost is your reference run.');
  });

  it('without a target your ghost is the run itself', () => {
    expect(ghostFooter({ ...base, targetSec: null, opponent: 'latest' })).toBe('Your ghost is your last run as you ran it. Set a target to make it faster.');
  });

  it('says when Compare Against leaves the target out', () => {
    expect(ghostFooter({ ...base, raceTarget: false })).toBe('Compare Against is set to Reference, so your ghost runs without this target.');
  });
});
