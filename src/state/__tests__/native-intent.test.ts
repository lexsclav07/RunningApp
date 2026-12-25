import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import * as incoming from '../incoming-ghost';
import { takeIncomingGhost } from '../incoming-ghost';
import { setStartRequest, takeStartRequest } from '../start-link';
import { redirectSystemPath } from '../../app/+native-intent';

let mockStatus: 'idle' | 'active' = 'idle';
jest.mock('@/state/controller-instance', () => ({ runController: { getSnapshot: () => ({ status: mockStatus }) } }));

const drain = () => {
  while (takeIncomingGhost() !== null);
};

beforeEach(() => {
  mockStatus = 'idle';
  drain();
  setStartRequest(null);
});

describe('redirectSystemPath', () => {
  it('queues a ghost file and opens the import screen', () => {
    const url = 'file:///private/var/mobile/Containers/Data/Application/ABC/Documents/Inbox/Sam%E2%80%99s%20ghost.ghostpace';
    expect(redirectSystemPath({ path: url, initial: true })).toBe('/import-ghost');
    // a warm start sends one event per file: they all wait their turn
    expect(redirectSystemPath({ path: 'file:///tmp/com.lexsclav.ghostpace-Inbox/b.ghostpace', initial: false })).toBe('/import-ghost');
    expect(takeIncomingGhost()).toBe(url);
    expect(takeIncomingGhost()).toBe('file:///tmp/com.lexsclav.ghostpace-Inbox/b.ghostpace');
    expect(takeIncomingGhost()).toBeNull();
    expect(takeStartRequest()).toBeNull();
  });

  it('during a run the run screen stays, and the ghost waits', () => {
    mockStatus = 'active';
    expect(redirectSystemPath({ path: 'file:///a/x.ghostpace', initial: false })).toBeNull();
    expect(takeIncomingGhost()).toBe('file:///a/x.ghostpace');
  });

  it('a file path is never routed as a screen, even when something throws', () => {
    const throwing = jest.spyOn(incoming, 'parseGhostFileUrl').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      expect(redirectSystemPath({ path: 'file:///a/x.ghostpace', initial: false })).toBe('/');
      expect(redirectSystemPath({ path: 'FILE:///a/backup.json', initial: false })).toBe('/');
      expect(redirectSystemPath({ path: '/history', initial: false })).toBe('/history');
    } finally {
      throwing.mockRestore();
    }
  });

  it('hands a start link to the Run tab and leaves other links alone', () => {
    expect(redirectSystemPath({ path: 'ghostpace://start?route=Hill', initial: true })).toBe('/');
    expect(takeStartRequest()).toEqual({ route: 'Hill', mode: null, initial: true });
    expect(takeStartRequest()).toBeNull();
    expect(redirectSystemPath({ path: '/history', initial: false })).toBe('/history');
    expect(takeStartRequest()).toBeNull();
    expect(takeIncomingGhost()).toBeNull();
  });
});
