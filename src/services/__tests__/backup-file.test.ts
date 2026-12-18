/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { duplicateRoute, exportBackup, parseBackup, updateRunNotes, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { seedSampleData } from '@/dev/sample-data';

import { pickBackup } from '../backup-file';
import { shareBackup } from '../export';

/** Files by name, as bytes, and every write made. */
const mockFiles = new Map<string, Buffer>();
const mockWrites: { name: string; append: boolean; chars: number }[] = [];
/** Bytes a read returns at most (a real handle returns what was asked for, but any amount must work). */
let mockReadBytes = 1 << 20;
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  FileMode: { ReadOnly: 'r' },
  File: class {
    readonly name: string;
    constructor(...parts: string[]) {
      this.name = parts[parts.length - 1];
    }
    get uri() {
      return `file:///${this.name}`;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    delete() {
      mockFiles.delete(this.name);
    }
    async write(text: string, o: { append?: boolean } = {}) {
      mockWrites.push({ name: this.name, append: !!o.append, chars: text.length });
      const before = o.append ? (mockFiles.get(this.name) ?? Buffer.alloc(0)) : Buffer.alloc(0);
      mockFiles.set(this.name, Buffer.concat([before, Buffer.from(text, 'utf8')]));
    }
    async text() {
      return (mockFiles.get(this.name) as Buffer).toString('utf8');
    }
    open() {
      const bytes = mockFiles.get(this.name) as Buffer;
      let offset = 0;
      return {
        readBytes: async (n: number) => {
          const part = new Uint8Array(bytes.subarray(offset, offset + Math.min(n, mockReadBytes)));
          offset += part.length;
          return part;
        },
        close: () => undefined,
      };
    }
  },
}));
const mockShared: string[] = [];
jest.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => void mockShared.push(uri) }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: 'picked.json' }] }),
}));

/** Characters export.ts writes at a time, at least. */
const PIECE = 1 << 20;

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-backup-file-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mockFiles.clear();
  mockWrites.length = 0;
  mockShared.length = 0;
  mockReadBytes = 1 << 20;
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('backup files', () => {
  it('Export Backup writes the file in pieces, and Restore reads it back in pieces as the same backup', async () => {
    const route = await seedSampleData(db);
    await updateRunNotes(db, route.baselineRunId, { note: 'Kept it easy – the wind’s “bad” today ☂️' });
    // the sample data alone is just under the 1 MB piece (about 1.03 million characters): a copy of its
    // route, with the recording's events again, takes the file over it
    await duplicateRoute(db, route.id, 'Sample Loop copy');
    await shareBackup(db);
    expect(mockShared).toHaveLength(1);
    const name = mockShared[0].replace('file:///', '');
    expect(name).toMatch(/^ghost-pace-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const text = (mockFiles.get(name) as Buffer).toString('utf8');
    expect(text.length).toBeGreaterThan(PIECE);
    // the first write makes the file, the rest add to it: each piece but the last is 1 MB or more, plus at
    // most one record (a run with its events is well under 1 MB)
    const writes = mockWrites.filter((w) => w.name === name);
    expect(writes.length).toBeGreaterThan(1);
    expect(writes.map((w) => w.append)).toEqual(writes.map((_, i) => i > 0));
    for (const w of writes.slice(0, -1)) expect(w.chars).toBeGreaterThanOrEqual(PIECE);
    for (const w of writes) expect(w.chars).toBeLessThan(2 * PIECE);

    const { exportedAt } = JSON.parse(text) as { exportedAt: number };
    expect(parseBackup(text)).toEqual(await exportBackup(db, exportedAt));

    // pieces of 4093 bytes split two-byte and longer characters between them
    mockFiles.set('picked.json', mockFiles.get(name) as Buffer);
    mockReadBytes = 4093;
    expect(await pickBackup()).toEqual(await exportBackup(db, exportedAt));
    // the picker's copy is deleted once read
    expect(mockFiles.has('picked.json')).toBe(false);
  });

  it('reads a character split across two reads, a byte at a time', async () => {
    await seedSampleData(db);
    const backup = await exportBackup(db, 1);
    backup.routes[0].name = 'Café ’round the “Loop” ☂️';
    mockFiles.set('picked.json', Buffer.from(JSON.stringify(backup), 'utf8'));
    mockReadBytes = 1;
    expect((await pickBackup())?.routes[0].name).toBe('Café ’round the “Loop” ☂️');
  });

  it('refuses a file that is not a backup, with the message for the runner, and deletes the copy', async () => {
    mockFiles.set('picked.json', Buffer.from('{"hello":', 'utf8'));
    await expect(pickBackup()).rejects.toThrow('This file isn’t a Ghost Pace backup.');
    expect(mockFiles.has('picked.json')).toBe(false);
  });
});
