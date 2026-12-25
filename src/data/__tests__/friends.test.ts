/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeRoute } from '@/core';

import { addGhost, friendForSender, getFriend, listFriends, listGhosts, renameFriend, type SqlDb } from '..';
import { additionFor, ghostText, parsedGhost } from '../testing/ghost-fixtures';
import { openNodeDb } from '../testing/node-sqlite';

const T0 = 1_800_000_000_000;
const DAY = 86_400_000;
const NOW = T0 + 30 * DAY;
const SHAPE = makeRoute('loop', { length: 900 });

/** A ghost file from `sender`, of a run of its own. */
const ghostFrom = (sender: string, id: string, seed: number) =>
  parsedGhost(ghostText({ shape: SHAPE, startMs: T0 + seed * DAY, seed, id, sender, routeName: null }), NOW);

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-friends-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('friends', () => {
  it('a later file with the same sender joins the same friend, even after a rename', async () => {
    await addGhost(db, additionFor(ghostFrom('Sam', 'one', 1), []), NOW);
    const [sam] = await listFriends(db);
    expect(sam).toMatchObject({ name: 'Sam', sentKey: 'sam' });
    await renameFriend(db, sam.id, 'Sam (work)');
    await addGhost(db, additionFor(ghostFrom('Sam', 'two', 2), []), NOW);
    // the cleaned name is the key: case and spacing don't make a new friend
    await addGhost(db, additionFor(ghostFrom('  SAM ', 'three', 3), []), NOW);
    expect(await listFriends(db)).toEqual([{ ...sam, name: 'Sam (work)' }]);
    expect((await listGhosts(db, { friendId: sam.id })).map((g) => g.ghostId)).toEqual(['three', 'two', 'one']);
    expect((await listGhosts(db)).every((g) => g.friendName === 'Sam (work)')).toBe(true);
    // another name is another friend
    await addGhost(db, additionFor(ghostFrom('Alexandra', 'four', 4), []), NOW);
    expect((await listFriends(db)).map((f) => f.name)).toEqual(['Alexandra', 'Sam (work)']);
  });

  it('a renamed friend’s name is cleaned like a sent one', async () => {
    const f = await friendForSender(db, 'Sam', NOW);
    await renameFriend(db, f.id, '  Sa‮m\u0000 ' + 'x'.repeat(40));
    expect((await getFriend(db, f.id))?.name).toBe(`Sam ${'x'.repeat(16)}`);
    await renameFriend(db, f.id, ' ​ ');
    expect((await getFriend(db, f.id))?.name).toBe('Friend');
    expect(await getFriend(db, 'nobody')).toBeNull();
  });

  it('friendForSender finds the friend or makes one', async () => {
    const a = await friendForSender(db, 'Sam', NOW);
    expect(a).toEqual({ id: a.id, name: 'Sam', sentKey: 'sam', createdAt: NOW });
    expect(await friendForSender(db, 'sam', NOW + 1)).toEqual(a);
    const unnamed = await friendForSender(db, '', NOW);
    expect(unnamed).toMatchObject({ name: 'Friend', sentKey: 'friend' });
    expect(await listFriends(db)).toHaveLength(2);
  });
});
