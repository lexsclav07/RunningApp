import { describe, expect, it, jest } from '@jest/globals';

import { backupFileName } from '../export';

jest.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

describe('backupFileName', () => {
  it('is dated with the day on this phone’s calendar, from just after midnight to just before the next', () => {
    // in Sydney the first is the day before in UTC; in New York the second is the day after
    expect(backupFileName(new Date(2026, 11, 17, 0, 1).getTime())).toBe('ghost-pace-backup-2026-12-17.json');
    expect(backupFileName(new Date(2026, 11, 17, 23, 59).getTime())).toBe('ghost-pace-backup-2026-12-17.json');
  });
});
