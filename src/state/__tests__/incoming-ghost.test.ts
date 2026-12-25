import { describe, expect, it } from '@jest/globals';

import { incomingGhostReceived, parseGhostFileUrl, queueIncomingGhost, takeIncomingGhost } from '../incoming-ghost';

describe('incoming ghost files', () => {
  it('knows a ghost file by its URL', () => {
    const inbox = 'file:///private/var/mobile/Containers/Data/Application/ABC/Documents/Inbox/Sam%E2%80%99s%20ghost.GHOSTPACE';
    expect(parseGhostFileUrl(inbox)).toBe(inbox);
    expect(parseGhostFileUrl('file:///tmp/com.lexsclav.ghostpace-Inbox/x.ghostpace')).toBe('file:///tmp/com.lexsclav.ghostpace-Inbox/x.ghostpace');
    // a query or fragment after the name still counts
    expect(parseGhostFileUrl('file:///a/x.ghostpace?x=1')).toBe('file:///a/x.ghostpace?x=1');
    expect(parseGhostFileUrl('file:///a/x.ghostpace#y')).toBe('file:///a/x.ghostpace#y');
    expect(parseGhostFileUrl('FILE:///a/x.Ghostpace')).toBe('FILE:///a/x.Ghostpace');
    // not a local file, or a link that names one: never
    expect(parseGhostFileUrl('https://example.com/x.ghostpace')).toBeNull();
    expect(parseGhostFileUrl('ghostpace://import-ghost?uri=file:///x.ghostpace')).toBeNull();
    expect(parseGhostFileUrl('/import-ghost?uri=file:///x.ghostpace')).toBeNull();
    expect(parseGhostFileUrl('file:///a/x.ghostpace.json')).toBeNull();
    expect(parseGhostFileUrl('file:///a/backup.json?.ghostpace')).toBeNull();
    expect(parseGhostFileUrl('ghostpace://start')).toBeNull();
  });

  it('queues several files, in order, once each', () => {
    expect(incomingGhostReceived()).toBe(false);
    expect(takeIncomingGhost()).toBeNull();
    queueIncomingGhost('file:///a/1.ghostpace');
    queueIncomingGhost('file:///a/2.ghostpace');
    queueIncomingGhost('file:///a/1.ghostpace'); // the same file again
    expect(incomingGhostReceived()).toBe(true);
    expect(takeIncomingGhost()).toBe('file:///a/1.ghostpace');
    expect(takeIncomingGhost()).toBe('file:///a/2.ghostpace');
    expect(takeIncomingGhost()).toBeNull();
    // remembered for the app's life, like a start link
    expect(incomingGhostReceived()).toBe(true);
  });
});
