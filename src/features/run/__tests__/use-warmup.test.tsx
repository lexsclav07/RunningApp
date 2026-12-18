import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Pressable, Text, type AppStateStatus } from 'react-native';

import { useWarmup } from '@/features/run/use-warmup';
import { watchWarmup } from '@/services/location';

const mockPerm: { foreground: string; background: string } = { foreground: 'undetermined', background: 'undetermined' };
const mockStop = jest.fn();
jest.mock('@/services/location', () => ({
  getPermissionState: jest.fn(async () => ({ ...mockPerm })),
  watchWarmup: jest.fn(async (cb: (fix: { hAcc: number }) => void) => {
    cb({ hAcc: 4 });
    return mockStop;
  }),
}));
// the Run tab stays in focus throughout, as it does under a permission alert or while you are in Settings
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));

function Probe() {
  const w = useWarmup(true);
  return (
    <Pressable onPress={w.refresh}>
      <Text>{`${w.permission} · ${w.quality} · ${w.accuracy}`}</Text>
    </Pressable>
  );
}

const settle = () => act(async () => {});
/** iOS reporting that the app is in front again (a permission alert closed, or you came back from Settings). */
async function appState(state: AppStateStatus) {
  for (const [, listener] of jest.mocked(AppState.addEventListener).mock.calls) await act(async () => void (listener as (s: AppStateStatus) => void)(state));
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPerm.foreground = 'undetermined';
});

describe('GPS warm-up on the Run tab', () => {
  it('reads location access again when the app comes back to the front, and starts the warm-up', async () => {
    await render(<Probe />);
    await settle();
    expect(screen.getByText('undetermined · none · null')).toBeTruthy();
    // Allow While Using, then back in the app
    mockPerm.foreground = 'granted';
    await appState('inactive');
    expect(screen.getByText('undetermined · none · null')).toBeTruthy();
    await appState('active');
    expect(screen.getByText('granted · good · 4')).toBeTruthy();
    expect(watchWarmup).toHaveBeenCalledTimes(1);
  });

  it('reads it again when asked, and stops the old warm-up before it starts another', async () => {
    mockPerm.foreground = 'denied';
    await render(<Probe />);
    await settle();
    expect(screen.getByText('denied · none · null')).toBeTruthy();
    mockPerm.foreground = 'granted';
    await fireEvent.press(screen.getByText('denied · none · null'));
    await settle();
    expect(screen.getByText('granted · good · 4')).toBeTruthy();
    await fireEvent.press(screen.getByText('granted · good · 4'));
    await settle();
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(watchWarmup).toHaveBeenCalledTimes(2);
  });

  it('stops listening when the Run tab goes', async () => {
    await render(<Probe />);
    await settle();
    const subs = jest.mocked(AppState.addEventListener).mock.results.map((r) => r.value as { remove: jest.Mock });
    expect(subs.length).toBeGreaterThan(0);
    await screen.unmount();
    for (const s of subs) expect(s.remove).toHaveBeenCalled();
  });
});
