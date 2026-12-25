import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';

import { gapTrail, statusOf } from '@/core';
import { HIT, palettes, type as typeScale } from '@/ui/theme';

import { GapHero, type GapHeroProps } from '../GapHero';

const reading = (advantage: number) => ({ advantage, status: statusOf(advantage) });
const SUMMARY = 'Ahead of your ghost by 12 seconds. Furthest ahead 18 seconds, furthest behind 6 seconds.';

function props(p: Partial<GapHeroProps> = {}): GapHeroProps {
  return {
    reading: reading(12),
    name: 'ghost',
    label: 'Ghost · target 24:30',
    trail: gapTrail([0, 18, -6, 12].map((advantage, i) => ({ d: i * 500, advantage }))),
    scale: 30,
    reliable: true,
    reason: null,
    lastPass: null,
    runSec: 600,
    ...p,
  };
}

async function hero(p: Partial<GapHeroProps> = {}) {
  const all = props(p);
  await render(<GapHero {...all} />);
  await layout();
}

/** Gives the graph a size, as the phone would. */
const layout = () => fireEvent(screen.getByRole('image'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } });

const trailOf = (...gaps: number[]) => gapTrail(gaps.map((advantage, i) => ({ d: i * 500, advantage })));
const styleOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style);
const reduceMotion = (on = true) => jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);

beforeEach(() => {
  // it is a mock already, which restoreAllMocks leaves as it is
  reduceMotion(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('GapHero', () => {
  it('leads with the signed gap, the side in words and which ghost it is', async () => {
    await hero();
    expect(screen.getByText('+00:12')).toBeTruthy();
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
    expect(screen.getByText('Ghost · target 24:30')).toBeTruthy();
    expect(screen.getByRole('header', { name: '12 seconds ahead of your ghost' })).toBeTruthy();
  });

  it('draws the gap so far, with the distance reached and the meter beside it', async () => {
    await hero();
    expect(screen.getByLabelText(SUMMARY)).toBeTruthy();
    expect(screen.getByTestId('gap-line')).toBeTruthy();
    expect(screen.getByText('1.50 km')).toBeTruthy();
    expect(screen.getByLabelText('Gap to your ghost').props.accessibilityValue).toMatchObject({ min: -30, max: 30, now: 12 });
  });

  it('behind the unscaled run while a target exists', async () => {
    await hero({ reading: reading(-12), name: 'reference', label: 'Reference · 25:02' });
    expect(screen.getByText('−00:12')).toBeTruthy();
    expect(screen.getByText('BEHIND REFERENCE')).toBeTruthy();
    expect(screen.getByText('Reference · 25:02')).toBeTruthy();
    expect(screen.getByLabelText(/^Behind your reference run by 12 seconds\./)).toBeTruthy();
  });

  it('a friend’s ghost: the words, VoiceOver and the meter name the friend', async () => {
    await hero({ name: { friend: 'Sam' }, label: 'Sam’s ghost · 23:58' });
    expect(screen.getByText('AHEAD OF SAM')).toBeTruthy();
    expect(screen.getByText('Sam’s ghost · 23:58')).toBeTruthy();
    expect(screen.getByRole('header', { name: '12 seconds ahead of Sam' })).toBeTruthy();
    expect(screen.getByLabelText(/^Ahead of Sam by 12 seconds\./)).toBeTruthy();
    expect(screen.getByLabelText('Gap to Sam')).toBeTruthy();
  });

  it.each([
    [12, 'YOU BEAT SAM', 'Race over. You beat Sam, 12 seconds ahead of Sam', palettes.light.aheadText],
    [-6, 'SAM WON', 'Race over. Sam won, 6 seconds behind Sam', palettes.light.behindText],
    [1, 'YOU BEAT SAM', 'Race over. You beat Sam, on target with Sam', palettes.light.aheadText],
    [0.2, 'DEAD HEAT', 'Race over. Dead heat, on target with Sam', palettes.light.label],
  ])('a race that is over at %s s says %s, in words and aloud, in place of the pass words', async (gap, words, spoken, color) => {
    await hero({ reading: reading(gap), name: { friend: 'Sam' }, over: true, lastPass: { side: gap > 0 ? 'ahead' : 'behind', runSec: 599 } });
    expect(screen.getByText(words)).toBeTruthy();
    expect(styleOf(words)).toMatchObject({ color });
    expect(screen.getByRole('header', { name: spoken })).toBeTruthy();
    expect(screen.queryByText(/PASSED/)).toBeNull();
  });

  it('an unreliable reading dims and says why', async () => {
    await hero({ reliable: false, reason: 'Off route · comparison paused' });
    expect(screen.getByText('Off route · comparison paused')).toBeTruthy();
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('gap-number').props.style)).toMatchObject({ opacity: 0.45 });
    expect(StyleSheet.flatten(screen.getByLabelText(SUMMARY).props.style)).toMatchObject({ opacity: 0.45 });
    // the words are no more certain than the number; the reason is the one bright line
    expect(styleOf('AHEAD OF GHOST')).toMatchObject({ opacity: 0.45 });
    expect(styleOf('Off route · comparison paused')).toMatchObject({ color: palettes.light.behindText, fontWeight: '600' });
    expect(styleOf('Off route · comparison paused').opacity).toBeUndefined();
  });

  it.each([
    [12, '+00:12', 'AHEAD OF GHOST', palettes.light.ahead, palettes.light.aheadText],
    [-12, '−00:12', 'BEHIND GHOST', palettes.light.behind, palettes.light.behindText],
    [1, '+00:01', 'ON TARGET', palettes.light.label, palettes.light.label],
  ])('%s s: the number takes the colour of the side, the words its darker tone', async (gap, number, words, big, small) => {
    await hero({ reading: reading(gap) });
    expect(styleOf(number)).toMatchObject({ color: big });
    expect(styleOf(words)).toMatchObject({ color: small });
    expect(styleOf(words).opacity).toBeUndefined();
  });

  it.each([null, gapTrail([])])('before the first reading it gives the reason and draws no line', async (trail) => {
    await hero({ reading: null, trail, reliable: false, reason: 'Head to the route start' });
    // your ghost stands where the number will be
    const number = within(screen.getByTestId('gap-number'));
    expect(number.getByTestId('ghost-shape', { includeHiddenElements: true })).toBeTruthy();
    expect(number.queryByText(/\d|−/)).toBeNull();
    expect(screen.getByText('Head to the route start')).toBeTruthy();
    expect(screen.getByText('Ghost · target 24:30')).toBeTruthy();
    expect(screen.getByTestId('gap-ghost-line')).toBeTruthy();
    expect(screen.queryByTestId('gap-line')).toBeNull();
  });

  it('says who passed whom for 3 s', async () => {
    await hero({ lastPass: { side: 'ahead', runSec: 598 } });
    expect(screen.getByText('PASSED YOUR GHOST')).toBeTruthy();
    expect(screen.queryByText('AHEAD OF GHOST')).toBeNull();
    await screen.rerender(<GapHero {...props({ lastPass: { side: 'ahead', runSec: 598 }, runSec: 602 })} />);
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
    expect(screen.queryByText('PASSED YOUR GHOST')).toBeNull();
  });

  it('a pause ends the pass words, as run time stands still, and resuming does not bring them back', async () => {
    const pass = { lastPass: { side: 'ahead' as const, runSec: 600 } };
    await hero();
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 601 })} />);
    expect(screen.getByText('PASSED YOUR GHOST')).toBeTruthy();
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 601, paused: 'Paused' })} />);
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
    expect(screen.queryByTestId('gap-flash')).toBeNull();
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 602 })} />);
    expect(screen.getByText('AHEAD OF GHOST')).toBeTruthy();
    expect(screen.queryByTestId('gap-flash')).toBeNull();
  });

  it('drops the pass words once you are on the other side again', async () => {
    await hero({ reading: reading(-4), lastPass: { side: 'ahead', runSec: 598 } });
    expect(screen.getByText('BEHIND GHOST')).toBeTruthy();
  });

  it('flashes once for a new pass, not for one from before it appeared, and never with Reduce Motion', async () => {
    const first = { side: 'behind' as const, runSec: 500 };
    await hero({ lastPass: first });
    expect(screen.queryByTestId('gap-flash')).toBeNull();
    const next = { lastPass: { side: 'ahead' as const, runSec: 600 } };
    await screen.rerender(<GapHero {...props(next)} />);
    expect(screen.getByTestId('gap-flash')).toBeTruthy();
    await screen.unmount();

    reduceMotion();
    await hero({ lastPass: first });
    await screen.rerender(<GapHero {...props(next)} />);
    expect(screen.queryByTestId('gap-flash')).toBeNull();
    expect(screen.getByText('PASSED YOUR GHOST')).toBeTruthy();
  });

  it('never flashes for a pass from a while ago, as after unlocking the phone', async () => {
    await hero();
    const pass = { lastPass: { side: 'ahead' as const, runSec: 600 } };
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 1800 })} />);
    expect(screen.queryByTestId('gap-flash')).toBeNull();
    await screen.unmount();

    // a flash mounted behind the lock screen waits for the first frame, so it has to go with the words
    await hero();
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 601 })} />);
    expect(screen.getByTestId('gap-flash')).toBeTruthy();
    await screen.rerender(<GapHero {...props({ ...pass, runSec: 604 })} />);
    expect(screen.queryByTestId('gap-flash')).toBeNull();
  });

  it('redraws the graph when the gap moves on', async () => {
    await hero();
    const line = () => screen.getByTestId('gap-line').props.d as string;
    const before = line();
    await screen.rerender(<GapHero {...props({ trail: trailOf(0, 18, -6, 12, 14) })} />);
    const longer = line();
    expect(longer).not.toBe(before);
    expect(screen.getByText('2.00 km')).toBeTruthy();
    // a thinned trail can move on without growing
    await screen.rerender(<GapHero {...props({ trail: trailOf(0, 18, -6, 12, 9) })} />);
    expect(line()).not.toBe(longer);
  });

  it('redraws the graph for a new scale, and dims it when the reading stops being reliable', async () => {
    await hero();
    expect(screen.getByText('+30 s')).toBeTruthy();
    await screen.rerender(<GapHero {...props({ scale: 60 })} />);
    expect(screen.getByText('+1 min')).toBeTruthy();
    expect(screen.getByText('−1 min')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByLabelText(SUMMARY).props.style).opacity).toBeUndefined();
    await screen.rerender(<GapHero {...props({ scale: 60, reliable: false, reason: 'GPS signal lost' })} />);
    expect(StyleSheet.flatten(screen.getByLabelText(SUMMARY).props.style)).toMatchObject({ opacity: 0.45 });
  });

  it('leaves the graph alone while the trail says the same', async () => {
    let reads = 0;
    // a copy with every publish, as the controller sends; its second gap counts how often it is drawn
    const copy = () => {
      const { points, ...extremes } = trailOf(0, 18, -6, 12);
      const counted = { d: points[1].d, get advantage() { reads++; return 18; } };
      return { ...extremes, points: [points[0], counted, ...points.slice(2)] };
    };
    await hero({ trail: copy() });
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    await screen.rerender(<GapHero {...props({ trail: copy(), runSec: 601 })} />);
    expect(reads).toBe(0);
  });

  it('cross-fades the number when it changes sides, and only then', async () => {
    jest.useFakeTimers();
    const timing = jest.spyOn(Animated, 'timing');
    await hero();
    timing.mockClear();
    await screen.rerender(<GapHero {...props({ reading: reading(11) })} />);
    expect(screen.queryByText('+00:12')).toBeNull();
    expect(timing).not.toHaveBeenCalled();

    await screen.rerender(<GapHero {...props({ reading: reading(1) })} />);
    expect(screen.getByText('+00:11')).toBeTruthy();
    expect(screen.getByText('+00:01')).toBeTruthy();
    expect(timing.mock.calls.map(([, o]) => [o.toValue, o.duration])).toEqual([[0, 250], [1, 250]]);
    await act(() => jest.advanceTimersByTimeAsync(300));
    expect(screen.queryByText('+00:11')).toBeNull();
    expect(screen.getByText('+00:01')).toBeTruthy();
  });

  it('swaps the number at once with Reduce Motion', async () => {
    reduceMotion();
    await hero();
    await screen.rerender(<GapHero {...props({ reading: reading(-3) })} />);
    expect(screen.getByText('−00:03')).toBeTruthy();
    expect(screen.queryByText('+00:12')).toBeNull();
  });

  it('switches comparison from the graph or its label, only when there are two', async () => {
    const onSwitch = jest.fn();
    await hero({ onSwitch });
    await fireEvent.press(screen.getByTestId('gap-graph'));
    const label = screen.getByRole('button', { name: 'Ghost · target 24:30' });
    await fireEvent.press(label);
    expect(onSwitch).toHaveBeenCalledTimes(2);
    expect(typeScale.subheadline.lineHeight + 2 * label.props.hitSlop).toBeGreaterThanOrEqual(HIT);
    await screen.unmount();

    await hero();
    expect(screen.queryByRole('button')).toBeNull();
    await fireEvent.press(screen.getByTestId('gap-graph'));
    expect(onSwitch).toHaveBeenCalledTimes(2);
  });

  it('can still switch while the reading is unreliable', async () => {
    const onSwitch = jest.fn();
    await hero({ onSwitch, reliable: false, reason: 'GPS signal lost' });
    expect(screen.getByText('GPS signal lost')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Ghost · target 24:30' }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it('marks a paused run on the graph', async () => {
    await hero({ paused: 'Auto-paused' });
    expect(screen.getByText('AUTO-PAUSED')).toBeTruthy();
  });
});
