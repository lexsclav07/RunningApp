import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Linking from 'expo-linking';

import SettingsScreen from '@/app/(tabs)/settings/index';
import { DEFAULT_SETTINGS } from '@/data';
import { PRIVACY_URL, SUPPORT_URL } from '@/ui/links';

jest.mock('@/state/data-store', () => ({
  useSettings: () => [jest.requireActual<typeof import('@/data')>('@/data').DEFAULT_SETTINGS, jest.fn()],
  useDb: () => ({}),
  useMutation: () => jest.fn(),
  useQuery: () => ({ data: false }),
}));
jest.mock('@/dev/sample-data', () => ({ hasSampleData: jest.fn(), removeSampleData: jest.fn(), seedSampleData: jest.fn() }));
jest.mock('@/services/backup-file', () => ({ pickBackup: jest.fn() }));
jest.mock('@/services/export', () => ({ shareBackup: jest.fn() }));
jest.mock('@/services/location', () => ({ getPermissionState: jest.fn(async () => ({ foreground: 'granted', background: 'granted' })), openAppSettings: jest.fn() }));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));

describe('Settings: what it says', () => {
  it('Announce: what each switch covers, and what is always given', async () => {
    await render(<SettingsScreen />);
    // "Target at risk." is an ahead-and-behind cue, so that switch turns it off
    expect(screen.getByLabelText('Ahead and Behind, When you pass or drop behind, and when your target is at risk')).toBeTruthy();
    expect(
      screen.getByText(
        'Choose what you hear and feel during a run. Route complete, off route and GPS warnings are always given, and so are Paused and Resumed when auto-pause stops the clock.',
      ),
    ).toBeTruthy();
  });

  it('the minimum gap is between ahead and behind changes, not between every cue', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByRole('button', { name: `Minimum Gap Between Changes, ${DEFAULT_SETTINGS.cueCooldownSec} s` })).toBeTruthy();
    expect(screen.queryByText('Minimum Gap Between Cues')).toBeNull();
  });

  it('the countdown asks you to keep the app open until Go', async () => {
    await render(<SettingsScreen />);
    expect(screen.getByText(/^The countdown gives you a few seconds to get ready\. Keep Ghost Pace open until Go\. Auto-pause/)).toBeTruthy();
    expect(screen.queryByText(/put your iPhone away/)).toBeNull();
  });

  it('location: says it is also used to check GPS while the Run tab is open', async () => {
    await render(<SettingsScreen />);
    expect(
      screen.getByText(
        'Choose Always so runs keep recording with your iPhone locked. Location is used during runs, and to check GPS while the Run tab is open. It never leaves this device.',
      ),
    ).toBeTruthy();
  });

  it('Data: a backup keeps your friends’ ghosts too', async () => {
    await render(<SettingsScreen />);
    expect(
      screen.getByText(
        'A backup holds every route and run with its raw GPS, and your friends’ ghosts, as one file you can keep in Files or iCloud Drive. Restoring only adds what’s missing. Sample data is a simulated route with five simulated runs and a friend’s ghost, marked “Sample”, so you can explore without running.',
      ),
    ).toBeTruthy();
  });

  it('About has Privacy Policy and Support rows that open the public pages', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Privacy Policy' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(PRIVACY_URL);
    await fireEvent.press(screen.getByRole('button', { name: 'Support' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(SUPPORT_URL);
    expect(PRIVACY_URL).toBe('https://lexsclav07.github.io/RunningApp/privacy/');
    expect(SUPPORT_URL).toBe('https://lexsclav07.github.io/RunningApp/');
  });
});
