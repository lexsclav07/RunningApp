import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Countdown } from '../Countdown';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

async function setup(seconds = 3) {
  const onTick = jest.fn<(n: number) => void>();
  const onDone = jest.fn();
  const onCancel = jest.fn();
  await render(<Countdown seconds={seconds} title="Hill loop" onTick={onTick} onDone={onDone} onCancel={onCancel} />);
  return { onTick, onDone, onCancel };
}

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

describe('Countdown', () => {
  it('counts 3, 2, 1 a second apart, then Go starts the run once', async () => {
    const { onTick, onDone } = await setup();
    expect(screen.getByTestId('countdown-value').props.children).toBe('3');
    expect(onTick.mock.calls.map((c) => c[0])).toEqual([3]);
    await wait(999);
    expect(onTick).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(screen.getByTestId('countdown-value').props.children).toBe('2');
    await wait(1000);
    expect(screen.getByLabelText('Starting in 1')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    await wait(1000);
    expect(screen.getByTestId('countdown-value').props.children).toBe('Go');
    expect(onTick.mock.calls.map((c) => c[0])).toEqual([3, 2, 1, 0]);
    expect(onDone).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('asks you to keep the app open until Go, as nothing keeps it running before then', async () => {
    await setup();
    expect(screen.getByText('Keep Ghost Pace open until Go. The clock starts then.')).toBeTruthy();
    expect(screen.queryByText(/Put your iPhone away/)).toBeNull();
  });

  it('Start Now skips the rest of the countdown', async () => {
    const { onTick, onDone } = await setup(5);
    await wait(1000);
    await fireEvent.press(screen.getByText('Start Now'));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onTick.mock.calls.map((c) => c[0])).toEqual([5, 4, 0]);
    await wait(10_000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('Cancel stops it without starting a run', async () => {
    const { onDone, onCancel, onTick } = await setup();
    await wait(1000);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await wait(10_000);
    expect(onDone).not.toHaveBeenCalled();
    expect(onTick.mock.calls.map((c) => c[0])).toEqual([3, 2]);
  });
});

describe('Countdown title', () => {
  it('“Anywhere vs …” with a long name stays on one line, shrinking to fit', async () => {
    await render(<Countdown seconds={3} title="Anywhere vs Alexandra Montgomery" onTick={jest.fn()} onDone={jest.fn()} onCancel={jest.fn()} />);
    const title = screen.getByText('Anywhere vs Alexandra Montgomery');
    expect(title.props.numberOfLines).toBe(1);
    expect(title.props.adjustsFontSizeToFit).toBe(true);
  });
});
