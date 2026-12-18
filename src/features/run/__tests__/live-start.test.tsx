import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ActionSheetIOS, Alert, type AlertButton } from 'react-native';

import LiveRun from '@/app/live';
import type { Settings } from '@/data';
import { feedbackService } from '@/services/feedback';
import { runController } from '@/state/controller-instance';
import { setPendingStart } from '@/state/pending-start';
import type { ControllerState } from '@/state/run-controller';

/** The controller's published state, which the screen follows as it does `useRun()`. */
const mockRun: { state: Partial<ControllerState>; listeners: Set<() => void> } = { state: { status: 'idle', snapshot: null }, listeners: new Set() };
const publish = (s: Partial<ControllerState>) => {
  mockRun.state = s;
  for (const l of mockRun.listeners) l();
};
jest.mock('@/state/use-run', () => ({
  useRun: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (l: () => void) => {
        mockRun.listeners.add(l);
        return () => mockRun.listeners.delete(l);
      },
      () => mockRun.state,
    ),
}));
jest.mock('@/state/controller-instance', () => ({
  runController: { recover: jest.fn(), finish: jest.fn(), discard: jest.fn(), pause: jest.fn(), resume: jest.fn(), setPrimary: jest.fn() },
}));
/** Settings as the run screen's own query has them: none until they are read. */
const mockSettings: { value: Partial<Settings> | undefined } = { value: undefined };
jest.mock('@/state/data-store', () => ({ useSettings: () => [mockSettings.value] }));
jest.mock('@/services/feedback', () => ({ feedbackService: { countdown: jest.fn() } }));
const mockScreenOptions: object[] = [];
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), dismissAll: jest.fn(), canGoBack: jest.fn(() => true) },
  Stack: {
    Screen: ({ options }: { options: object }) => {
      mockScreenOptions.push(options);
      return null;
    },
  },
}));

const SETTINGS = { runScreenAlwaysDark: true, haptics: true, audioCues: true };
/** A route run as the controller publishes it at the start (enough for the screen). */
const ACTIVE = {
  status: 'active',
  routeName: 'Riverside Loop',
  source: 'gps',
  tracking: 'background',
  trail: null,
  gapScale: 10,
  lastPass: null,
  referenceFinishSec: 1538,
  targetFinishSec: null,
  opponent: 'reference',
  snapshot: {
    phase: 'running',
    runSec: 0,
    movingSec: 0,
    distance: 0,
    paceSecPerKm: null,
    avgPaceSecPerKm: null,
    autoPaused: false,
    gps: { quality: 'good', accuracy: 4, lastFixAgeSec: 0 },
    route: null,
  },
} as unknown as ControllerState;

const settle = () => act(async () => {});
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const lastStatusBar = () => (mockScreenOptions.at(-1) as { statusBarStyle?: string } | undefined)?.statusBarStyle;

beforeEach(() => {
  // the countdown's ticks
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockRun.state = { status: 'idle', snapshot: null };
  mockSettings.value = SETTINGS;
  mockScreenOptions.length = 0;
  setPendingStart(null);
  jest.mocked(runController.recover).mockResolvedValue(false);
});
afterEach(() => {
  jest.useRealTimers();
});

describe('the countdown', () => {
  it('counts every number out loud, though the screen reads its settings after it opens', async () => {
    mockSettings.value = undefined;
    const begin = jest.fn(async () => undefined);
    setPendingStart({ begin, countdownSec: 3, title: 'Riverside Loop' });
    await render(<LiveRun />);
    mockSettings.value = SETTINGS;
    await screen.rerender(<LiveRun />);
    expect(screen.getByTestId('countdown-value').props.children).toBe('3');
    await wait(3000);
    expect(jest.mocked(feedbackService.countdown).mock.calls.map((c) => c[0])).toEqual([3, 2, 1, 0]);
    expect(begin).toHaveBeenCalledTimes(1);
  });
});

describe('the run screen with no run', () => {
  it('opened from the Live Activity of a run that has ended: says so, and Close leaves it', async () => {
    await render(<LiveRun />);
    await settle();
    expect(runController.recover).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No Run in Progress')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('as the first screen of a launch, Close opens the app', async () => {
    jest.mocked(router.canGoBack).mockReturnValue(false);
    await render(<LiveRun />);
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('an interrupted run is recovered into it, without a word about no run', async () => {
    jest.mocked(runController.recover).mockImplementation(async () => {
      publish(ACTIVE);
      return true;
    });
    await render(<LiveRun />);
    await settle();
    expect(screen.queryByText('No Run in Progress')).toBeNull();
    expect(screen.getByText('Riverside Loop')).toBeTruthy();
  });

  it('while finishing, it neither says there is no run nor leaves on its own before the summary opens', async () => {
    mockRun.state = ACTIVE;
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_, pick) => pick(0));
    // the controller publishes idle before finish() returns
    jest.mocked(runController.finish).mockImplementation(async () => {
      publish({ status: 'idle', snapshot: null });
      return { runId: 'r1' } as Awaited<ReturnType<typeof runController.finish>>;
    });
    await render(<LiveRun />);
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await settle();
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/summary/[runId]', params: { runId: 'r1' } });
    expect(runController.recover).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();
    expect(screen.queryByText('No Run in Progress')).toBeNull();
  });

  it('nor while discarding', async () => {
    mockRun.state = ACTIVE;
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_, pick) => pick(1));
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons?: AlertButton[]) => buttons?.find((b) => b.text === 'Discard')?.onPress?.());
    jest.mocked(runController.discard).mockImplementation(async () => publish({ status: 'idle', snapshot: null }));
    await render(<LiveRun />);
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await settle();
    expect(router.dismissAll).toHaveBeenCalledTimes(1);
    expect(runController.recover).not.toHaveBeenCalled();
    expect(screen.queryByText('No Run in Progress')).toBeNull();
  });
});

describe('the status bar', () => {
  it.each([
    ['the countdown', () => setPendingStart({ begin: async () => undefined, countdownSec: 3, title: 'Riverside Loop' })],
    ['a run', () => void (mockRun.state = ACTIVE)],
  ])('is light on the dark screen during %s, as the screen sets it itself (a full-screen modal)', async (_, setup) => {
    setup();
    await render(<LiveRun />);
    expect(lastStatusBar()).toBe('light');
  });

  it('follows the screen when Dark Run Screen is off', async () => {
    mockSettings.value = { ...SETTINGS, runScreenAlwaysDark: false };
    mockRun.state = ACTIVE;
    await render(<LiveRun />);
    expect(lastStatusBar()).toBe('dark');
  });
});
