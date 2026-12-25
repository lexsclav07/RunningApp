/** @jest-environment node */
/// <reference types="node" />
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { File } from 'expo-file-system';

import { GHOST_MAX_BYTES, GHOST_MIME, GHOST_UTI } from '@/core';

import { pickGhostFile, readGhostFile, shareGhostFile, sweepGhostInbox } from '../ghost-file';

const APP = 'file:///var/mobile/Containers/Data/Application/ABC';
const INBOX = `${APP}/Documents/Inbox`;

/** Files by URI, as bytes; a size here overrides the bytes' length (so no 16 MiB file is made). */
const mockFiles = new Map<string, Buffer>();
const mockSizes = new Map<string, number>();
const mockDirs = new Set<string>();
jest.mock('expo-file-system', () => {
  const join = (parts: unknown[]) =>
    parts
      .map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri))
      .map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, '')))
      .join('/');
  class File {
    readonly uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      return mockSizes.get(this.uri) ?? mockFiles.get(this.uri)?.length ?? 0;
    }
    delete() {
      if (!mockFiles.delete(this.uri)) throw new Error('no such file');
    }
    async write(text: string) {
      if (!mockDirs.has(this.uri.slice(0, this.uri.lastIndexOf('/')))) throw new Error('no such folder');
      mockFiles.set(this.uri, Buffer.from(text, 'utf8'));
    }
    async text() {
      const b = mockFiles.get(this.uri);
      if (!b) throw new Error('no such file');
      return b.toString('utf8');
    }
  }
  class Directory {
    readonly uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockDirs.has(this.uri);
    }
    create() {
      mockDirs.add(this.uri);
    }
    delete() {
      mockDirs.delete(this.uri);
      for (const k of [...mockFiles.keys()]) if (k.startsWith(`${this.uri}/`)) mockFiles.delete(k);
    }
    list() {
      if (!mockDirs.has(this.uri)) throw new Error('no such folder');
      return [...mockFiles.keys()].filter((k) => k.slice(0, k.lastIndexOf('/')) === this.uri).map((k) => new File(k));
    }
  }
  return {
    File,
    Directory,
    Paths: {
      get document() {
        return new Directory('file:///var/mobile/Containers/Data/Application/ABC/Documents/');
      },
      get cache() {
        return new Directory('file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/');
      },
    },
  };
});
const mockShared: { uri: string; options: unknown; files: string[] }[] = [];
jest.mock('expo-sharing', () => ({
  shareAsync: async (uri: string, options: unknown) => void mockShared.push({ uri, options, files: [...mockFiles.keys()] }),
}));
let mockPicked: { canceled: true; assets: null } | { canceled: false; assets: { uri: string }[] } = { canceled: true, assets: null };
const mockPickerCalls: unknown[] = [];
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: async (o: unknown) => {
    mockPickerCalls.push(o);
    return mockPicked;
  },
}));
let mockEnvironment = 'standalone';
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get executionEnvironment() {
      return mockEnvironment;
    },
  },
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
}));

const put = (uri: string, text: string) => {
  mockDirs.add(uri.slice(0, uri.lastIndexOf('/')));
  mockFiles.set(uri, Buffer.from(text, 'utf8'));
};

beforeEach(() => {
  mockFiles.clear();
  mockSizes.clear();
  mockDirs.clear();
  mockShared.length = 0;
  mockPickerCalls.length = 0;
  mockEnvironment = 'standalone';
});

describe('readGhostFile', () => {
  it('refuses a file that has gone, is empty or is too large', async () => {
    expect(await readGhostFile(`${INBOX}/x.ghostpace`)).toEqual({ ok: false, error: 'gone' });
    put(`${INBOX}/empty.ghostpace`, '');
    expect(await readGhostFile(`${INBOX}/empty.ghostpace`)).toEqual({ ok: false, error: 'damaged' });
    put(`${INBOX}/big.ghostpace`, '{}');
    mockSizes.set(`${INBOX}/big.ghostpace`, GHOST_MAX_BYTES + 1);
    expect(await readGhostFile(`${INBOX}/big.ghostpace`)).toEqual({ ok: false, error: 'tooLarge' });
    // a copy that can never be opened isn't kept either
    expect(mockFiles.has(`${INBOX}/big.ghostpace`)).toBe(false);
    expect(mockFiles.has(`${INBOX}/empty.ghostpace`)).toBe(false);
    // exactly the limit is read
    put(`${INBOX}/big.ghostpace`, '{}');
    mockSizes.set(`${INBOX}/big.ghostpace`, GHOST_MAX_BYTES);
    expect(await readGhostFile(`${INBOX}/big.ghostpace`)).toEqual({ ok: true, text: '{}' });
  });

  it('deletes the file once read, but only inside the app’s own inboxes and caches', async () => {
    const own = [
      `${INBOX}/Sam%E2%80%99s%20ghost.ghostpace`,
      `file:///private/var/mobile/Containers/Data/Application/ABC/Documents/Inbox/b.ghostpace`,
      `${APP}/tmp/com.lexsclav.ghostpace-Inbox/c.ghostpace`,
      `file:///private/var/mobile/Containers/Data/Application/ABC/tmp/com.lexsclav.ghostpace-Inbox/d.ghostpace`,
      `${APP}/Library/Caches/DocumentPicker/E1/e.ghostpace`,
    ];
    for (const uri of own) {
      put(uri, 'ghost');
      expect(await readGhostFile(uri)).toEqual({ ok: true, text: 'ghost' });
      expect(mockFiles.has(uri)).toBe(false);
    }
    const elsewhere = [
      `${APP}/Documents/x.ghostpace`,
      `${APP}/Documents/Inbox/../ghostpace.db`,
      `${APP}/Documents/Inbox/%2E%2E/y.ghostpace`,
      `${APP}/tmp/z.ghostpace`,
      `${APP}/tmp/Inbox-not/z.ghostpace`,
      'file:///var/mobile/Containers/Data/Application/OTHER/Documents/Inbox/x.ghostpace',
      'file:///private/var/mobile/Library/Mobile%20Documents/com~apple~CloudDocs/x.ghostpace',
      'file:///tmp/com.lexsclav.ghostpace-Inbox/x.ghostpace',
    ];
    for (const uri of elsewhere) {
      put(uri, 'ghost');
      expect(await readGhostFile(uri)).toEqual({ ok: true, text: 'ghost' });
      expect(mockFiles.has(uri)).toBe(true);
    }
  });

  it('a file it can’t read is damaged', async () => {
    put(`${INBOX}/x.ghostpace`, 'ghost');
    const text = jest.spyOn(File.prototype, 'text').mockImplementation(async () => {
      throw new Error('denied');
    });
    try {
      expect(await readGhostFile(`${INBOX}/x.ghostpace`)).toEqual({ ok: false, error: 'damaged' });
    } finally {
      text.mockRestore();
    }
  });
});

describe('sweepGhostInbox', () => {
  it('deletes the inbox’s files that aren’t waiting to be opened, and nothing else', () => {
    put(`${INBOX}/old.ghostpace`, 'x');
    put(`${INBOX}/queued%20one.ghostpace`, 'x');
    put(`${APP}/Documents/ghostpace.db`, 'x');
    sweepGhostInbox([`file:///private/var/mobile/Containers/Data/Application/ABC/Documents/Inbox/queued%20one.ghostpace`]);
    expect([...mockFiles.keys()].sort()).toEqual([`${APP}/Documents/ghostpace.db`, `${INBOX}/queued%20one.ghostpace`].sort());
    mockDirs.clear();
    expect(() => sweepGhostInbox([])).not.toThrow(); // no inbox yet
  });
});

describe('shareGhostFile', () => {
  it('writes the file to a cleared ghost-out folder and opens the share sheet with its type', async () => {
    put(`${APP}/Library/Caches/ghost-out/older.ghostpace`, 'old');
    await shareGhostFile('Lex’s ghost – Riverside Loop.ghostpace', '{"format":"ghostpace.ghost"}', 'Send Ghost');
    const uri = `${APP}/Library/Caches/ghost-out/Lex’s ghost – Riverside Loop.ghostpace`;
    expect(mockShared).toEqual([{ uri, options: { mimeType: GHOST_MIME, UTI: GHOST_UTI, dialogTitle: 'Send Ghost' }, files: [uri] }]);
    // kept after the sheet closes: an AirDrop may still be sending
    expect(mockFiles.get(uri)?.toString('utf8')).toBe('{"format":"ghostpace.ghost"}');
  });
});

describe('pickGhostFile', () => {
  it('asks the picker for the ghost type, by its MIME type', async () => {
    expect(await pickGhostFile()).toBeNull();
    mockPicked = { canceled: false, assets: [{ uri: `${APP}/Library/Caches/DocumentPicker/x.ghostpace` }] };
    expect(await pickGhostFile()).toBe(`${APP}/Library/Caches/DocumentPicker/x.ghostpace`);
    expect(mockPickerCalls).toEqual([
      { type: GHOST_MIME, copyToCacheDirectory: true, multiple: false },
      { type: GHOST_MIME, copyToCacheDirectory: true, multiple: false },
    ]);
  });

  it('in Expo Go, where the type isn’t registered, it asks for any file', async () => {
    mockEnvironment = 'storeClient';
    mockPicked = { canceled: false, assets: [{ uri: 'file:///x' }] };
    await pickGhostFile();
    expect(mockPickerCalls).toEqual([{ type: '*/*', copyToCacheDirectory: true, multiple: false }]);
  });
});
