import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet, processColor } from 'react-native';

import type { Climb, GapPoint } from '@/core';
import { palettes } from '@/ui/theme';

import { GapPlot, gapSummary } from '../GapPlot';

const points: GapPoint[] = [0, 4, 9, 3, -6, -2, 12].map((advantage, i) => ({ d: i * 500, advantage }));
const climbs: Climb[] = [{ startD: 800, endD: 1400, gain: 30, avgGrade: 0.05, maxGrade: 0.08 }];
const LABEL = 'Ahead of your ghost by 12 seconds.';

type PlotProps = Parameters<typeof GapPlot>[0];

async function plot(p: Partial<PlotProps> = {}, size = { width: 320, height: 200 }) {
  await render(<GapPlot points={points} scale={30} xMax={3000} variant="live" accessibilityLabel={LABEL} {...p} />);
  await fireEvent(screen.getByLabelText(LABEL), 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...size } } });
}

const { ahead, behind, label } = palettes.light;
const rgb = (color: string) => (processColor(color) as number) & 0xffffff;
const hosts = (type: string) => screen.container.queryAll((e) => e.type === type);
/** A gradient's stops as the native view gets them: offset, then ARGB. */
const stopsOf = (gradient: number[]) =>
  Array.from({ length: gradient.length / 2 }, (_, i) => ({ offset: gradient[2 * i], color: gradient[2 * i + 1] & 0xffffff }));

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GapPlot', () => {
  it('is one labelled image', async () => {
    await plot();
    const root = screen.getByLabelText(LABEL);
    expect(root.props.accessibilityRole).toBe('image');
    expect(root.props.accessible).toBe(true);
  });

  it('live: the line, you, the scale and how far you are', async () => {
    await plot();
    expect(screen.getByTestId('gap-line')).toBeTruthy();
    expect(screen.getByTestId('gap-fill')).toBeTruthy();
    expect(screen.getByTestId('gap-you')).toBeTruthy();
    expect(screen.getByText('+30 s')).toBeTruthy();
    expect(screen.getByText('−30 s')).toBeTruthy();
    expect(screen.getByText('start')).toBeTruthy();
    expect(screen.getByText('3.00 km')).toBeTruthy();
  });

  it.each([
    ['live', 'C'],
    ['report', 'CC'],
  ] as const)('%s: the furthest points a trail keeps make no nick in the line', async (variant, curves) => {
    // 300 m over about 300 pt: the middle point lies within a point of the peak
    await plot({ variant, xMax: 300, points: [{ d: 0, advantage: 0 }, { d: 299.5, advantage: 9 }, { d: 300, advantage: 9.1 }] });
    expect((screen.getByTestId('gap-line').props.d as string).match(/C/g)!.join('')).toBe(curves);
  });

  it('labels larger scales in minutes', async () => {
    await plot({ scale: 120 });
    expect(screen.getByText('+2 min')).toBeTruthy();
    expect(screen.getByText('−2 min')).toBeTruthy();
  });

  it('live: before the first reading only the ghost line shows', async () => {
    await plot({ points: [], xMax: 0 });
    expect(screen.getByTestId('gap-ghost-line')).toBeTruthy();
    expect(screen.queryByTestId('gap-line')).toBeNull();
    expect(screen.queryByTestId('gap-you')).toBeNull();
    expect(screen.queryByText('+30 s')).toBeNull();
    expect(screen.queryByText('start')).toBeNull();
  });

  it('live: one reading shows you next to the meter, without a line', async () => {
    await plot({ points: points.slice(0, 1), xMax: 0 });
    expect(screen.getByTestId('gap-you').queryAll((e) => e.type === 'RNSVGCircle').map((c) => c.props.cx)).toEqual([304, 304, 304]);
    expect(screen.queryByTestId('gap-line')).toBeNull();
  });

  it.each(['live', 'report'] as const)('%s: the guide lines have a height to draw in', async (variant) => {
    await plot({ variant });
    const guides = screen.getAllByTestId('gap-guide');
    expect(guides).toHaveLength(2);
    // on iPhone the height prop alone doesn't size the view; the web takes it, so previews can't show this
    for (const guide of guides) expect(StyleSheet.flatten(guide.props.style)).toMatchObject({ flex: 1, height: 1 });
  });

  it('fills with the ahead colour above the ghost line and the behind colour below it', async () => {
    await plot();
    const [fill] = hosts('RNSVGLinearGradient');
    expect(screen.getByTestId('gap-fill').props.fill).toMatchObject({ brushRef: fill.props.name });
    // half-way down the gradient is the ghost line
    expect((Number(fill.props.y1) + Number(fill.props.y2)) / 2).toBe(screen.getByTestId('gap-ghost-line').props.y1);
    const stops = stopsOf(fill.props.gradient as number[]);
    const offsets = (color: string) => stops.filter((s) => s.color === rgb(color)).map((s) => s.offset);
    expect(offsets(ahead)).toEqual([0, expect.any(Number), 0.5]);
    expect(offsets(behind)).toEqual([0.5, expect.any(Number), 1]);
    expect(stops.map((s) => s.color)).toEqual([ahead, ahead, ahead, behind, behind, behind].map(rgb));
  });

  it.each([
    ['ahead', 12, ahead],
    ['behind', -12, behind],
    ['on target', 1, label],
  ])('your halo takes the colour of the side you are on: %s', async (_, advantage, color) => {
    await plot({ points: [{ d: 0, advantage: -advantage }, { d: 3000, advantage }] });
    const [halo] = hosts('RNSVGRadialGradient');
    expect(screen.getByTestId('gap-you').queryAll((e) => e.type === 'RNSVGCircle')[0].props.fill).toMatchObject({ brushRef: halo.props.name });
    expect(stopsOf(halo.props.gradient as number[]).map((s) => s.color)).toEqual([rgb(color), rgb(color)]);
  });

  it('report: adds hills and kilometres', async () => {
    await plot({ variant: 'report', height: 180, climbs });
    // 3 km across 320 − 34 pt: the hill runs from 800 to 1400 m
    const [hill] = screen.getByTestId('gap-climb-0').queryAll((e) => e.type === 'RNSVGRect');
    expect(hill.props.x).toBeCloseTo((800 / 3000) * 286);
    expect(hill.props.width).toBeCloseTo((600 / 3000) * 286);
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('3 km')).toBeTruthy();
    expect(screen.getByText('+30 s')).toBeTruthy();
    expect(screen.getByTestId('gap-you')).toBeTruthy();
  });

  it('mini: the line, the fill and the ghost line only', async () => {
    await plot({ variant: 'mini', height: 64, climbs });
    expect(screen.getByTestId('gap-line')).toBeTruthy();
    expect(screen.getByTestId('gap-fill')).toBeTruthy();
    expect(screen.getByTestId('gap-ghost-line')).toBeTruthy();
    expect(screen.queryByTestId('gap-you')).toBeNull();
    expect(screen.queryByTestId('gap-climb-0')).toBeNull();
    expect(screen.queryByText('+30 s')).toBeNull();
    expect(screen.queryByText('start')).toBeNull();
  });

  it('mini: the largest gap uses the full height, but a level race stays level', async () => {
    const heights = () => (screen.getByTestId('gap-fill').props.d as string).match(/[ML][\d.]+ ([\d.]+)/g)!.map((m) => Number(m.split(' ')[1]));
    await plot({ variant: 'mini', height: 64, points: [{ d: 0, advantage: 12 }, { d: 3000, advantage: 12 }] });
    expect(Math.min(...heights())).toBe(2);
    await screen.unmount();
    await plot({ variant: 'mini', height: 64, points: [{ d: 0, advantage: 1 }, { d: 3000, advantage: 1 }] });
    expect(Math.min(...heights())).toBe(27);
  });

  it('fills its parent, or takes the height it is given', async () => {
    await plot();
    expect(StyleSheet.flatten(screen.getByLabelText(LABEL).props.style)).toMatchObject({ flex: 1 });
    await screen.unmount();
    await plot({ variant: 'mini', height: 64 });
    expect(StyleSheet.flatten(screen.getByLabelText(LABEL).props.style)).toMatchObject({ height: 64 });
  });

  it('dims when the reading is unreliable', async () => {
    await plot({ dimmed: true });
    expect(StyleSheet.flatten(screen.getByLabelText(LABEL).props.style)).toMatchObject({ opacity: 0.45 });
  });

  it('draws in from the left over 600 ms', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    await plot({ variant: 'mini', height: 64, drawIn: true });
    // the window starts one width to the left of its place, its content one width to the right of the window
    const reveal = screen.getByTestId('gap-reveal');
    expect(StyleSheet.flatten(reveal.props.style).transform).toEqual([{ translateX: -320 }]);
    const [content] = reveal.queryAll((e) => e.parent === reveal);
    expect(StyleSheet.flatten(content.props.style).transform).toEqual([{ translateX: 320 }]);
    expect(timing).toHaveBeenCalledTimes(1);
    expect(timing.mock.calls[0][1]).toMatchObject({ toValue: 1, duration: 600, useNativeDriver: true });
    // new points don't draw it in again
    await screen.rerender(<GapPlot points={points.slice(1)} scale={30} xMax={3000} variant="mini" height={64} drawIn accessibilityLabel={LABEL} />);
    expect(timing).toHaveBeenCalledTimes(1);
  });

  it('shows the whole line at once with Reduce Motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await plot({ variant: 'mini', height: 64, drawIn: true });
    expect(screen.getByTestId('gap-line')).toBeTruthy();
    expect(screen.queryByTestId('gap-reveal')).toBeNull();
  });
});

describe('gapSummary', () => {
  it('says the gap now and the extremes', () => {
    expect(gapSummary({ maxAhead: 18, maxBehind: 6, current: 12 })).toBe(
      'Ahead of your ghost by 12 seconds. Furthest ahead 18 seconds, furthest behind 6 seconds.',
    );
    expect(gapSummary({ maxAhead: 1, maxBehind: 65, current: -60.4 }, 'reference')).toBe(
      'Behind reference by 1 minute. Furthest ahead 1 second, furthest behind 1 minute 5 seconds.',
    );
  });
  it('says when you are level, and when you were never ahead or behind', () => {
    expect(gapSummary({ maxAhead: 8, maxBehind: 0.2, current: -1.4 })).toBe(
      'On target with your ghost. Furthest ahead 8 seconds, never behind.',
    );
    expect(gapSummary({ maxAhead: 0, maxBehind: 5, current: -5 })).toBe(
      'Behind your ghost by 5 seconds. Never ahead, furthest behind 5 seconds.',
    );
    expect(gapSummary({ maxAhead: 0, maxBehind: 0, current: 0 })).toBe('On target with your ghost.');
  });
  it('copes without a reading', () => {
    expect(gapSummary({ maxAhead: 0, maxBehind: 0, current: null })).toBe('No comparison with your ghost yet.');
    expect(gapSummary({ maxAhead: 4, maxBehind: 0, current: null })).toBe('Furthest ahead 4 seconds, never behind.');
  });
});
