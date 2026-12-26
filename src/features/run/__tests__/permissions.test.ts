import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert, type AlertButton } from 'react-native';

import { ensureRunPermissions } from '@/features/run/permissions';
import { requestBackgroundPermission, requestForegroundPermission } from '@/services/location';

const mockPerm = { foreground: 'granted', background: 'undetermined' };
jest.mock('@/services/location', () => ({
  getPermissionState: jest.fn(async () => ({ ...mockPerm })),
  requestForegroundPermission: jest.fn(async () => {
    mockPerm.foreground = 'granted';
    return 'granted';
  }),
  // the runner keeps "While Using"; expo-location reports that as undetermined again after the next launch
  requestBackgroundPermission: jest.fn(async () => 'denied'),
  openAppSettings: jest.fn(async () => undefined),
}));

/** Answers every explanation with `answer` ("Continue", "Not Now"), and lists their titles. */
function answerWith(answer: string): string[] {
  const titles: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons?: AlertButton[]) => {
    titles.push(title ?? '');
    buttons?.find((b) => b.text === answer)?.onPress?.();
  });
  return titles;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPerm.foreground = 'granted';
  mockPerm.background = 'undetermined';
});

describe('location permissions before a run', () => {
  it('asks for Always once, then not again after the next launch', async () => {
    const titles = answerWith('Continue');
    const remember = jest.fn(async () => undefined);
    expect(await ensureRunPermissions({ asked: false, remember })).toBe(true);
    expect(titles).toEqual(['Keep Tracking When Locked']);
    expect(requestBackgroundPermission).toHaveBeenCalledTimes(1);
    expect(remember).toHaveBeenCalledTimes(1);
    // the next launch: iOS won't show its prompt again, so neither the explanation nor the request comes
    expect(await ensureRunPermissions({ asked: true, remember })).toBe(true);
    expect(titles).toEqual(['Keep Tracking When Locked']);
    expect(requestBackgroundPermission).toHaveBeenCalledTimes(1);
  });

  it('a refused Always request (as in Expo Go) still lets the run start, recording with the app open', async () => {
    answerWith('Continue');
    jest.mocked(requestBackgroundPermission).mockRejectedValueOnce(new Error('Background location is not available'));
    const remember = jest.fn(async () => undefined);
    expect(await ensureRunPermissions({ asked: false, remember })).toBe(true);
    expect(remember).toHaveBeenCalledTimes(1);
  });

  it('asks again later when the runner chose Not Now, as iOS has not asked yet', async () => {
    const titles = answerWith('Not Now');
    const remember = jest.fn(async () => undefined);
    expect(await ensureRunPermissions({ asked: false, remember })).toBe(true);
    expect(titles).toEqual(['Keep Tracking When Locked']);
    expect(requestBackgroundPermission).not.toHaveBeenCalled();
    expect(remember).not.toHaveBeenCalled();
  });

  it('says your runs stay on this iPhone unless you send one', async () => {
    mockPerm.foreground = 'undetermined';
    const messages: string[] = [];
    jest.spyOn(Alert, 'alert').mockImplementation((_title, message, buttons?: AlertButton[]) => {
      messages.push(message ?? '');
      buttons?.find((b) => b.text === 'Continue')?.onPress?.();
    });
    await ensureRunPermissions({ asked: true, remember: jest.fn(async () => undefined) });
    expect(messages[0]).toBe(
      'Ghost Pace uses GPS to measure where you are on your route and compare you with your ghost. Your runs stay on this iPhone unless you send one.',
    );
  });

  it('still asks for location itself first', async () => {
    mockPerm.foreground = 'undetermined';
    const titles = answerWith('Continue');
    expect(await ensureRunPermissions({ asked: true, remember: jest.fn(async () => undefined) })).toBe(true);
    expect(titles).toEqual(['Location for Your Runs']);
    expect(requestForegroundPermission).toHaveBeenCalledTimes(1);
  });

  it('says nothing more once Always is allowed', async () => {
    mockPerm.background = 'granted';
    const titles = answerWith('Continue');
    expect(await ensureRunPermissions({ asked: false, remember: jest.fn(async () => undefined) })).toBe(true);
    expect(titles).toEqual([]);
  });
});
