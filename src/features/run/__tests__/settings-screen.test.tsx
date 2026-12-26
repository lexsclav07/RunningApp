import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings/index';
import { DEFAULT_SETTINGS, type Settings } from '@/data';
import { pickGhostFile } from '@/services/ghost-file';
import { queuedGhosts, takeIncomingGhost } from '@/state/incoming-ghost';
import { PRIVACY_URL, SUPPORT_URL } from '@/ui/links';

const mockSettings: { current: Settings } = { current: jest.requireActual<typeof import('@/data')>('@/data').DEFAULT_SETTINGS };
const mockSave = jest.fn(async (_patch: Partial<Settings>) => undefined);
jest.mock('@/state/data-store', () => ({
  useSettings: () => [mockSettings.current, mockSave],
  useDb: () => ({}),
  useMutation: () => jest.fn(),
  useQuery: () => ({ data: false }),
}));
jest.mock('@/dev/sample-data', () => ({ hasSampleData: jest.fn(), removeSampleData: jest.fn(), seedSampleData: jest.fn() }));
jest.mock('@/services/backup-file', () => ({ pickBackup: jest.fn() }));
jest.mock('@/services/export', () => ({ shareBackup: jest.fn() }));
jest.mock('@/services/location', () => ({ getPermissionState: jest.fn(async () => ({ foreground: 'granted', background: 'granted' })), openAppSettings: jest.fn() }));
jest.mock('@/services/ghost-file', () => ({ pickGhostFile: jest.fn(async () => null) }));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), router: { push: jest.fn() } }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings.current = DEFAULT_SETTINGS;
  while (takeIncomingGhost() !== null);
});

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
        'Choose Always so runs keep recording with your iPhone locked. Location is used during runs, and to check GPS while the Run tab is open. Your runs leave this iPhone only in files you send: ghosts, GPX files and backups.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/It never leaves this device/)).toBeNull();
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

describe('Settings: Friends', () => {
  it('sits between Location and Data, with your name, Import Ghost… and what they are for', async () => {
    await render(<SettingsScreen />);
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers.slice(headers.indexOf('LOCATION'), headers.indexOf('DATA') + 1)).toEqual(['LOCATION', 'FRIENDS', 'DATA']);
    expect(screen.getByRole('button', { name: 'Your Name, Not Set' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import Ghost…' })).toBeTruthy();
    expect(screen.getByText('Your name goes with every ghost you send. To send one, open any of your runs and tap Send Ghost.')).toBeTruthy();
  });

  it('Your Name is asked with what friends see, cleaned, and saved', async () => {
    mockSettings.current = { ...DEFAULT_SETTINGS, senderName: 'Lex' };
    const prompt = jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, callback) => {
      if (typeof callback === 'function') callback('  Alexandra \u200b ');
    });
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Your Name, Lex' }));
    expect(prompt).toHaveBeenCalledWith('Your Name', 'Friends see this name on the ghosts you send.', expect.any(Function), 'plain-text', 'Lex');
    expect(mockSave).toHaveBeenCalledWith({ senderName: 'Alexandra' });
  });

  it('an empty name is no name', async () => {
    mockSettings.current = { ...DEFAULT_SETTINGS, senderName: 'Lex' };
    jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, callback) => {
      if (typeof callback === 'function') callback('   ');
    });
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Your Name, Lex' }));
    expect(mockSave).toHaveBeenCalledWith({ senderName: null });
  });

  it('Import Ghost… queues the file picked and opens the import screen', async () => {
    jest.mocked(pickGhostFile).mockResolvedValueOnce('file:///var/mobile/Library/Caches/DocumentPicker/sam.ghostpace');
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Import Ghost…' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/import-ghost'));
    expect(queuedGhosts()).toEqual(['file:///var/mobile/Library/Caches/DocumentPicker/sam.ghostpace']);
  });

  it('Import Ghost… cancelled does nothing', async () => {
    await render(<SettingsScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Import Ghost…' }));
    await waitFor(() => expect(pickGhostFile).toHaveBeenCalled());
    expect(router.push).not.toHaveBeenCalled();
    expect(queuedGhosts()).toEqual([]);
  });
});
