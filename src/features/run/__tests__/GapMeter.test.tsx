import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';

import { PLOT_INSETS } from '@/features/charts/gap-geometry';

import { GapMeter } from '../GapMeter';

/** How much of each half is filled, 0…1. */
const filled = (side: 'ahead' | 'behind') => {
  const style = StyleSheet.flatten(screen.getByTestId(`meter-fill-${side}`).props.style) as { transform: { scaleY: number }[] };
  return style.transform[0].scaleY;
};

const root = () => screen.getByLabelText('Gap to your ghost');

const meter = (advantage: number | null, scale = 20) => render(<GapMeter advantage={advantage} scale={scale} name="ghost" />);

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GapMeter', () => {
  it('ahead: fills up from the ghost line', async () => {
    await meter(12);
    expect(filled('ahead')).toBeCloseTo(0.6);
    expect(filled('behind')).toBe(0);
    expect(root().props.accessibilityValue).toEqual({ min: -20, max: 20, now: 12, text: '12 seconds ahead' });
    // the upper half fills from its bottom edge, the lower half from its top edge
    expect(StyleSheet.flatten(screen.getByTestId('meter-fill-ahead').props.style)).toMatchObject({ transformOrigin: 'bottom' });
    expect(StyleSheet.flatten(screen.getByTestId('meter-fill-behind').props.style)).toMatchObject({ transformOrigin: 'top' });
  });

  it('behind: fills down from the ghost line', async () => {
    await meter(-12);
    expect(filled('behind')).toBeCloseTo(0.6);
    expect(filled('ahead')).toBe(0);
    expect(root().props.accessibilityValue).toEqual({ min: -20, max: 20, now: -12, text: '12 seconds behind' });
  });

  it.each([0, 0.4, null])('%s: no fill', async (advantage) => {
    await meter(advantage);
    expect(filled('ahead')).toBe(0);
    expect(filled('behind')).toBe(0);
  });

  it('says when there is nothing to compare yet', async () => {
    await meter(null);
    expect(root().props.accessibilityValue).toEqual({ min: -20, max: 20, now: 0, text: 'no reading yet' });
  });

  it('a gap beyond the largest scale fills it exactly', async () => {
    await meter(900, 600);
    expect(filled('ahead')).toBe(1);
    expect(root().props.accessibilityValue).toEqual({ min: -600, max: 600, now: 600, text: '15 minutes ahead' });
    await screen.unmount();
    await meter(-900, 600);
    expect(filled('behind')).toBe(1);
  });

  it('spans the same height as the graph', async () => {
    await meter(12);
    expect(StyleSheet.flatten(root().props.style)).toMatchObject({
      paddingTop: PLOT_INSETS.live.top,
      paddingBottom: PLOT_INSETS.live.bottom,
      width: 28,
    });
  });

  it('shows the fill on both sides of the ghost, so a small gap is never hidden behind it', async () => {
    await meter(3);
    const disc = StyleSheet.flatten(screen.getByTestId('meter-ghost').props.style) as { width: number; alignSelf: string };
    expect((28 - disc.width) / 2).toBeGreaterThanOrEqual(3);
    expect(disc.alignSelf).toBe('center');
  });

  it('springs to a new gap, or jumps there with Reduce Motion', async () => {
    const spring = jest.spyOn(Animated, 'spring');
    await meter(4);
    await screen.rerender(<GapMeter advantage={-8} scale={20} name="ghost" />);
    expect(spring).toHaveBeenCalledTimes(1);
    expect(spring.mock.calls[0][1]).toMatchObject({ toValue: -0.4, useNativeDriver: true });
    await screen.unmount();

    spring.mockClear();
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await meter(4);
    await screen.rerender(<GapMeter advantage={-8} scale={20} name="ghost" />);
    expect(spring).not.toHaveBeenCalled();
    expect(filled('behind')).toBeCloseTo(0.4);
    expect(filled('ahead')).toBe(0);
  });
});
