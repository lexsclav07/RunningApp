/// <reference types="node" />
/**
 * The import screen (spec §4): what a ghost file offers in each state, with its exact words, and what each
 * button stores. Your routes and Sam's run are simulated separately on the same streets, in a real database.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Alert } from 'react-native';

import ImportGhost from '@/app/import-ghost';
import { formatDistance, formatFinish, formatPace, makeRoute, type SimRoutePoint } from '@/core';
import { listFriends, listGhosts, listRoutes, type SqlDb } from '@/data';
import { ghostText, parsedGhost } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { recordRoute } from '@/data/testing/route-fixtures';
import type { readGhostFile } from '@/services/ghost-file';
import { DataProvider } from '@/state/data-store';
import { commitImport, planImport } from '@/state/ghost-import';
import { queueIncomingGhost, queuedGhosts, takeIncomingGhost } from '@/state/incoming-ghost';
import { getSelection, selectAnywhereGhost, selectRoute, setRunMode } from '@/state/selection';
import { formatDay, formatShortDay } from '@/ui/dates';

const mockDb: { current?: SqlDb } = {};
jest.mock('@/data/expo-db', () => ({ openAppDb: async () => mockDb.current }));
const mockFiles = new Map<string, Awaited<ReturnType<typeof readGhostFile>>>();
jest.mock('@/services/ghost-file', () => ({
  readGhostFile: jest.fn(async (uri: string) => mockFiles.get(uri) ?? { ok: false, error: 'gone' }),
}));
const mockRun = { status: 'idle' as 'idle' | 'active' };
jest.mock('@/state/use-run', () => ({ useRun: () => ({ status: mockRun.status, friend: null }) }));
jest.mock('@/state/ghost-import', () => {
  const actual = jest.requireActual<typeof import('@/state/ghost-import')>('@/state/ghost-import');
  return { ...actual, planImport: jest.fn(actual.planImport) };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  type MockOptions = { title?: string; headerLeft?: () => React.ReactNode; headerRight?: () => React.ReactNode };
  return {
    // the title bar, drawn in the screen so its buttons can be pressed
    Stack: {
      Screen: ({ options }: { options?: MockOptions }) =>
        React.createElement(View, null, options?.headerLeft?.(), React.createElement(Text, { testID: 'title' }, options?.title ?? ''), options?.headerRight?.()),
    },
    router: { back: jest.fn(), dismissAll: jest.fn(), navigate: jest.fn(), push: jest.fn() },
  };
});

const DAY = 86_400_000;
/** In the past, as every time in a ghost file must be. */
const T0 = Math.floor((Date.now() - 30 * DAY) / DAY) * DAY + 7 * 3600_000;
const LOOP = makeRoute('loop', { length: 2000 });
const INBOX = 'file:///private/var/mobile/Containers/Data/Application/A1/Documents/Inbox/';
const WAIT = { timeout: 10_000 };
// a test can wait up to WAIT more than once, and a full parallel run is slower than one file alone
jest.setTimeout(30_000);

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  jest.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-import-screen-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mockDb.current = db;
  mockFiles.clear();
  mockRun.status = 'idle';
  while (takeIncomingGhost() !== null);
  selectRoute(null);
  setRunMode('route');
  selectAnywhereGhost(null);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

/** Sam's file of a run on `shape`. */
const samFile = (shape: SimRoutePoint[], o: Partial<Parameters<typeof ghostText>[0]> = {}) => ghostText({ shape, startMs: T0, seed: 21, speed: 3.4, ...o });

/** A ghost file opened from Mail: its text, in the app's inbox, queued to open. */
function arrive(text: string, name = 'sam'): string {
  const uri = `${INBOX}${name}.ghostpace`;
  mockFiles.set(uri, { ok: true, text });
  queueIncomingGhost(uri);
  return uri;
}

const riverside = () => recordRoute(db, LOOP, { id: 'rec', name: 'Riverside Loop', startMs: T0 - 10 * DAY });

async function open() {
  await render(
    <DataProvider>
      <ImportGhost />
    </DataProvider>,
  );
}

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ['runs', 'routes', 'friends', 'run_fixes', 'run_markers']) {
    out[t] = (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n;
  }
  return out;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const title = () => screen.getByTestId('title').props.children;

describe('Import: what a ghost offers', () => {
  it('fits a route of yours: one Race on button per route, Anywhere, and what racing it means', async () => {
    await riverside();
    const text = samFile(LOOP);
    const p = parsedGhost(text, Date.now());
    arrive(text);
    await open();
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    expect(title()).toBe('Sam’s Ghost');
    expect(button('Add')).toBeTruthy();
    expect(button('Cancel')).toBeTruthy();
    expect(button(`Race Anywhere · ${formatDistance((await planReady(text)).anywhere!.distance)}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add “/ })).toBeNull();
    expect(
      screen.getByText(
        'Sam’s run follows your Riverside Loop from start to finish, so you race it point by point, hills and all. It’s always labelled with Sam’s name and never counts as your run.',
      ),
    ).toBeTruthy();
    // the file's own route, as Sam ran it
    expect(screen.getByText(`Canal Path · ${formatDistance(p.ghost.route!.geometry.length)} · ${formatDay(p.ghost.run.startedAt)}`)).toBeTruthy();
    expect(screen.getByText('FROM SAM')).toBeTruthy();
    expect(screen.queryByText('SIMULATED')).toBeNull();
    // the friend, and the run itself
    expect(screen.getByRole('button', { name: 'Name, Sam' })).toBeTruthy();
    expect(screen.getByText('SAM’S RUN')).toBeTruthy();
    expect(screen.getByText(`${formatDistance(p.recording.distance)} · ${formatPace(p.recording.avgPaceSecPerKm)} /km`)).toBeTruthy();
    expect(screen.queryByText(/^Measured on your route/)).toBeNull();
  }, 30_000);

  it('no route of yours fits: Add “Canal Path” as a Route, then Anywhere', async () => {
    const text = samFile(LOOP);
    arrive(text);
    await open();
    await screen.findByRole('button', { name: 'Add “Canal Path” as a Route' }, WAIT);
    const plan = await planReady(text);
    const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(labels.indexOf('Add “Canal Path” as a Route')).toBeLessThan(labels.indexOf(`Race Anywhere · ${formatDistance(plan.anywhere!.distance)}`));
    expect(
      screen.getByText('Sam’s run doesn’t match any of your routes. Add Sam’s route to race it there, or race it anywhere by distance.'),
    ).toBeTruthy();
  });

  it('no route in the file: Anywhere alone, ending at Sam’s distance', async () => {
    const text = samFile(LOOP, { routeName: null });
    arrive(text);
    await open();
    const distance = formatDistance((await planReady(text)).anywhere!.distance);
    await screen.findByRole('button', { name: `Race Anywhere · ${distance}` }, WAIT);
    expect(screen.queryByRole('button', { name: /^Race on|^Add “/ })).toBeNull();
    expect(screen.getByText(`Race Sam’s time at each distance on any streets. The race ends at ${distance}.`)).toBeTruthy();
  });

  it('a simulated run says so, with a badge', async () => {
    arrive(samFile(LOOP, { simulated: true }));
    await open();
    await screen.findByText('Sam made this run with simulated GPS.', {}, WAIT);
    expect(screen.getByText('SIMULATED')).toBeTruthy();
  });

  it('a different time on your route is explained', async () => {
    // Sam's cool-down runs on past your finish, so his own time is longer than the one on your route
    const street = makeRoute('straight', { length: 3600 });
    const slice = (fromM: number, toEndM: number) => street.slice(Math.round(fromM / 2), street.length - Math.round(toEndM / 2));
    await recordRoute(db, slice(300, 300), { id: 'rec', name: 'High Street', startMs: T0 - 10 * DAY });
    const text = samFile(slice(300, 250));
    arrive(text);
    await open();
    await screen.findByRole('button', { name: 'Race on High Street' }, WAIT);
    const own = parsedGhost(text, Date.now()).ghost.run.finishSec;
    expect(screen.getByText(`Measured on your route. Sam’s own time was ${formatFinish(own)}.`)).toBeTruthy();
    // the big time is the one you race: Sam's, measured on your route
    expect(screen.getByText(formatFinish((await planReady(text)).fits[0].finishSec))).toBeTruthy();
  }, 30_000);

  it('checking: says so with a spinner, with Add off and no race buttons yet', async () => {
    await riverside();
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    const actual = jest.requireActual<typeof import('@/state/ghost-import')>('@/state/ghost-import');
    jest.mocked(planImport).mockImplementationOnce(async (d, text, onProgress, onParsed) =>
      actual.planImport(d, text, async () => {
        await gate;
        await onProgress?.();
      }, onParsed),
    );
    arrive(samFile(LOOP));
    await open();
    await screen.findByText('Checking your routes…', {}, WAIT);
    expect(title()).toBe('Sam’s Ghost');
    expect(button('Add').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByRole('button', { name: /^Race/ })).toBeNull();
    await act(async () => go());
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    expect(screen.queryByText('Checking your routes…')).toBeNull();
    expect(button('Add').props.accessibilityState).toMatchObject({ disabled: false });
  }, 30_000);

  it('already added: no Add but Done, when it was added, and the races still on offer', async () => {
    await riverside();
    const text = samFile(LOOP);
    await commitImport(db, await planReady(text), { kind: 'add' });
    const added = (await listGhosts(db))[0].addedAt;
    const before = await counts();
    arrive(text);
    await open();
    await screen.findByText(`You added this ghost on ${formatShortDay(added)}.`, {}, WAIT);
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(button('Race on Riverside Loop')).toBeTruthy();
    await fireEvent.press(button('Done'));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('your own run: says so, and Close', async () => {
    await riverside();
    arrive(samFile(LOOP, { id: 'rec', sender: 'Lex' }));
    await open();
    await screen.findByText('This is your own run. Race it from your runs.', {}, WAIT);
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    await fireEvent.press(button('Close'));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('during a run the race buttons are off, and Add still works', async () => {
    await riverside();
    mockRun.status = 'active';
    arrive(samFile(LOOP));
    await open();
    await screen.findByText('Finish your run first.', {}, WAIT);
    expect(button('Race on Riverside Loop').props.accessibilityState).toMatchObject({ disabled: true });
    expect(button(/^Race Anywhere/).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(button('Add'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1), WAIT);
    expect(await listGhosts(db)).toHaveLength(1);
    expect(router.navigate).not.toHaveBeenCalled();
  }, 30_000);
});

describe('Import: errors', () => {
  it.each([
    ['notGhost', () => arrive('{"hello":1}'), 'This file isn’t a Ghost Pace ghost.'],
    ['newer', () => arrive(JSON.stringify({ format: 'ghostpace.ghost', version: 2 })), 'This ghost comes from a newer version of Ghost Pace. Update the app, then try again.'],
    ['damaged', () => arrive(JSON.stringify({ format: 'ghostpace.ghost', version: 1 })), 'This ghost is damaged and can’t be opened.'],
    [
      'tooLarge',
      () => {
        mockFiles.set(`${INBOX}big.ghostpace`, { ok: false, error: 'tooLarge' });
        queueIncomingGhost(`${INBOX}big.ghostpace`);
      },
      'This ghost is too large to open.',
    ],
    ['gone', () => queueIncomingGhost(`${INBOX}gone.ghostpace`), 'This ghost was already opened.'],
    ['nothing queued', () => undefined, 'This ghost was already opened.'],
  ])('%s', async (_kind, setup, message) => {
    setup();
    await open();
    await screen.findByText(message, {}, WAIT);
    expect(screen.getByText('Can’t Open This Ghost')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    await fireEvent.press(button('Close'));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('tooShort: says how far it goes', async () => {
    const text = samFile(makeRoute('straight', { length: 250 }), { routeName: null });
    const plan = await planImport(db, text);
    arrive(text);
    await open();
    await screen.findByText(`This ghost is too short to race. It covers ${formatDistance((plan as { distance: number }).distance)}.`, {}, WAIT);
    expect(screen.getByText('Can’t Open This Ghost')).toBeTruthy();
  });
});

describe('Import: what the buttons store', () => {
  it('Cancel adds nothing', async () => {
    await riverside();
    const before = await counts();
    arrive(samFile(LOOP));
    await open();
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    await fireEvent.press(button('Cancel'));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('Race on adds the ghost, chooses it on that route, and goes to the Run tab', async () => {
    const routeId = await riverside();
    arrive(samFile(LOOP));
    await open();
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    await fireEvent.press(button('Race on Riverside Loop'));
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/'), WAIT);
    expect(jest.mocked(router.dismissAll).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(router.navigate).mock.invocationCallOrder[0]);
    const [ghost] = await listGhosts(db);
    expect(ghost.placements.map((p) => p.routeId)).toEqual([routeId]);
    expect(getSelection()).toMatchObject({ routeId, mode: 'route', routeGhostId: ghost.ghostId });
  }, 30_000);

  it('Race Anywhere adds the ghost and chooses it for Anywhere', async () => {
    arrive(samFile(LOOP, { routeName: null }));
    await open();
    await screen.findByRole('button', { name: /^Race Anywhere/ }, WAIT);
    await fireEvent.press(button(/^Race Anywhere/));
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/'), WAIT);
    const [ghost] = await listGhosts(db);
    expect(getSelection()).toMatchObject({ mode: 'anywhere', anywhereGhostId: ghost.ghostId });
  });

  it('Add as a Route makes Sam’s route and chooses Sam on it', async () => {
    arrive(samFile(LOOP));
    await open();
    await screen.findByRole('button', { name: 'Add “Canal Path” as a Route' }, WAIT);
    await fireEvent.press(button('Add “Canal Path” as a Route'));
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/'), WAIT);
    const [route] = await listRoutes(db);
    expect(route.name).toBe('Canal Path');
    const [ghost] = await listGhosts(db);
    expect(getSelection()).toMatchObject({ routeId: route.id, mode: 'route', routeGhostId: ghost.ghostId });
  });

  it('a renamed friend is stored with the new name', async () => {
    jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, callback) => {
      if (typeof callback === 'function') callback('Samuel');
    });
    arrive(samFile(LOOP));
    await open();
    await screen.findByRole('button', { name: 'Name, Sam' }, WAIT);
    await fireEvent.press(button('Name, Sam'));
    expect(title()).toBe('Samuel’s Ghost');
    expect(screen.getByText('FROM SAMUEL')).toBeTruthy();
    await fireEvent.press(button('Add'));
    await waitFor(() => expect(router.back).toHaveBeenCalled(), WAIT);
    expect((await listFriends(db)).map((f) => f.name)).toEqual(['Samuel']);
  });

  it('a friend you renamed before keeps that name', async () => {
    await commitImport(db, await planReady(samFile(LOOP, { id: 'first' })), { kind: 'add' });
    await db.runAsync("UPDATE friends SET name = 'Sammy'");
    arrive(samFile(LOOP, { id: 'second', seed: 22 }));
    await open();
    await screen.findByRole('button', { name: 'Name, Sammy' }, WAIT);
    expect(title()).toBe('Sammy’s Ghost');
  });

  it('the next file opens when one is done', async () => {
    arrive(samFile(LOOP), 'sam');
    arrive(samFile(LOOP, { id: 'alex-1', sender: 'Alex', seed: 31 }), 'alex');
    await open();
    await screen.findByRole('button', { name: 'Name, Sam' }, WAIT);
    await fireEvent.press(button('Cancel'));
    await screen.findByRole('button', { name: 'Name, Alex' }, WAIT);
    expect(router.back).not.toHaveBeenCalled();
    expect(queuedGhosts()).toEqual([]);
    await fireEvent.press(button('Cancel'));
    expect(router.back).toHaveBeenCalledTimes(1);
  }, 30_000);
});

/** The plan for `text`, as the screen gets it (planImport writes nothing). */
async function planReady(text: string) {
  const actual = jest.requireActual<typeof import('@/state/ghost-import')>('@/state/ghost-import');
  const plan = await actual.planImport(db, text);
  if (plan.kind !== 'ready') throw new Error(`not ready: ${plan.kind}`);
  return plan;
}
