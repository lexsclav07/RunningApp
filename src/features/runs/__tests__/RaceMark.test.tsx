import { afterEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import type { RunSummary } from '@/core';
import type { RunRecord } from '@/data';
import { palettes } from '@/ui/theme';

import { RaceMark } from '../RaceMark';

const SERIES = [0, 4, -3, 8, 14].map((advantage, i) => ({ d: i * 500, advantage }));

function run(route: object | null, mode: 'record' | 'route' = 'route'): RunRecord {
  const base = { completed: true, baselineFinalAdvantage: null, ghostFinalAdvantage: null, baselineSeries: SERIES, ghostSeries: [] };
  return { id: 'r', mode, summary: { route: route && { ...base, ...route } } as unknown as RunSummary } as RunRecord;
}

const original = Dimensions.get('window');
const setWindow = (width: number, fontScale: number) => Dimensions.set({ window: { width, height: 667, scale: 2, fontScale } });

afterEach(() => {
  Dimensions.set({ window: original });
});

const pillColor = (letter: string) => StyleSheet.flatten(screen.getByText(letter).parent!.props.style).backgroundColor;

describe('RaceMark', () => {
  it('W: beat the ghost', async () => {
    await render(<RaceMark run={run({ ghostFinalAdvantage: 14.2, baselineFinalAdvantage: -3 })} />);
    expect(screen.getByLabelText('Beat your ghost by 0:14')).toBeTruthy();
    expect(screen.getByText('W')).toBeTruthy();
    expect(pillColor('W')).toBe(palettes.light.aheadText);
  });

  it('L: the ghost won', async () => {
    await render(<RaceMark run={run({ baselineFinalAdvantage: -5 })} />);
    expect(screen.getByLabelText('Ghost won by 0:05')).toBeTruthy();
    expect(screen.getByText('L')).toBeTruthy();
    expect(pillColor('L')).toBe(palettes.light.behindText);
  });

  it('–: a dead heat', async () => {
    await render(<RaceMark run={run({ baselineFinalAdvantage: 0.3 })} />);
    expect(screen.getByLabelText('Dead heat')).toBeTruthy();
    expect(screen.getByText('–')).toBeTruthy();
    expect(pillColor('–')).toBe(palettes.light.fillStrong);
  });

  it.each([
    ['the recording of a route', run({ baselineFinalAdvantage: 0 }, 'record')],
    ['an unfinished run', run({ completed: false, baselineFinalAdvantage: 4 })],
    ['an old summary without series or advantages', run({ baselineFinalAdvantage: undefined, ghostFinalAdvantage: undefined, baselineSeries: undefined, ghostSeries: undefined })],
    ['a run without a route', run(null)],
  ])('is empty for %s', async (_, r) => {
    await render(<RaceMark run={r} />);
    expect(screen.toJSON()).toBeNull();
  });

  it('draws the gap beside the letter, 60 × 24 pt', async () => {
    setWindow(375, 1);
    await render(<RaceMark run={run({ baselineFinalAdvantage: 14 })} />);
    expect(StyleSheet.flatten(screen.getByTestId('race-sparkline').props.style)).toMatchObject({ width: 60 });
    const plot = screen.getByLabelText('Gap to your ghost along the route');
    expect(StyleSheet.flatten(plot.props.style)).toMatchObject({ height: 24 });
    await fireEvent(plot, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 60, height: 24 } } });
    const line = (screen.getByTestId('gap-line').props.d as string).match(/-?[\d.]+/g)!.map(Number);
    // from inset to inset: it starts level with the ghost and finishes at its furthest ahead
    expect(line.slice(0, 2)).toEqual([2, 12]);
    expect(line.slice(-2)).toEqual([58, 2]);
  });

  it('is the letter alone when the run kept no series', async () => {
    setWindow(375, 1);
    await render(<RaceMark run={run({ baselineFinalAdvantage: 14, baselineSeries: SERIES.slice(0, 1) })} />);
    expect(screen.getByText('W')).toBeTruthy();
    expect(screen.queryByTestId('race-sparkline')).toBeNull();
  });

  it('leaves the line out at large text sizes, so the date keeps its room', async () => {
    setWindow(375, 1.35);
    await render(<RaceMark run={run({ baselineFinalAdvantage: 14 })} />);
    expect(screen.getByLabelText('Beat your ghost by 0:14')).toBeTruthy();
    expect(screen.queryByTestId('race-sparkline')).toBeNull();
  });
});
