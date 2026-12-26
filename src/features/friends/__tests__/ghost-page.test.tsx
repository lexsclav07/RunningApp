/// <reference types="node" />
/**
 * The ghost page (spec §11): a friend's ghost, where it can be raced, your races against it, and looking
 * after it (rename, delete). Real database; Sam's run and your routes are simulated on the same streets.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Alert, type AlertButton } from 'react-native';

import GhostPage from '@/app/ghost/[ghostId]';
import { computeRunProfile, formatClock, formatDistance, formatFinish, formatPace, makeRoute, simulateRun, toEvents } from '@/core';
import { appendEvents, completeRun, createActiveRun, getRoute, getRun, listFriends, listGhosts, listRuns, type PersistedRunConfig, type SqlDb } from '@/data';
import { ghostText } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { recordRoute } from '@/data/testing/route-fixtures';
import { DataProvider } from '@/state/data-store';
import { commitImport, matchGhostToRoutes, planImport, type ImportChoice } from '@/state/ghost-import';
import { getSelection, selectAnywhereGhost, selectRoute, setRunMode } from '@/state/selection';
import { formatDayTime } from '@/ui/dates';

const mockDb: { current?: SqlDb } = {};
jest.mock('@/data/expo-db', () => ({ openAppDb: async () => mockDb.current }));
const mockRun: { status: 'idle' | 'active'; friend: { ghostId: string } | null } = { status: 'idle', friend: null };
jest.mock('@/state/use-run', () => ({ useRun: () => mockRun }));
jest.mock('@/state/ghost-import', () => {
  const actual = jest.requireActual<typeof import('@/state/ghost-import')>('@/state/ghost-import');
  return { ...actual, matchGhostToRoutes: jest.fn(actual.matchGhostToRoutes) };
});
const mockParams = { ghostId: 'sam-run-1' };
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  type MockOptions = { title?: string; headerLeft?: () => React.ReactNode; headerRight?: () => React.ReactNode };
  return {
    Stack: {
      Screen: ({ options }: { options?: MockOptions }) =>
        React.createElement(View, null, options?.headerLeft?.(), React.createElement(Text, { testID: 'title' }, options?.title ?? ''), options?.headerRight?.()),
    },
    router: { back: jest.fn(), dismissAll: jest.fn(), navigate: jest.fn(), push: jest.fn() },
    useLocalSearchParams: () => mockParams,
  };
});

const DAY = 86_400_000;
const T0 = Math.floor((Date.now() - 30 * DAY) / DAY) * DAY + 7 * 3600_000;
const LOOP = makeRoute('loop', { length: 2000 });
const WAIT = { timeout: 10_000 };
// a test can wait up to WAIT more than once, and a full parallel run is slower than one file alone
jest.setTimeout(30_000);

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  jest.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-ghost-page-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mockDb.current = db;
  mockRun.status = 'idle';
  mockRun.friend = null;
  selectRoute(null);
  setRunMode('route');
  selectAnywhereGhost(null);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

const riverside = () => recordRoute(db, LOOP, { id: 'rec', name: 'Riverside Loop', startMs: T0 - 10 * DAY });

/** Sam's ghost, imported with `choice` (Add by default). */
async function samGhost(choice: ImportChoice = { kind: 'add' }, o: Partial<Parameters<typeof ghostText>[0]> = {}) {
  const plan = await planImport(db, ghostText({ shape: LOOP, startMs: T0, seed: 21, speed: 3.4, ...o }));
  if (plan.kind !== 'ready') throw new Error(plan.kind);
  return commitImport(db, plan, choice);
}

/** A run of yours on the route against Sam's placement there, `speed` m/s (faster than his 3.4 wins). */
async function raceSam(routeId: string, id: string, speed: number) {
  const route = (await getRoute(db, routeId))!;
  const [ghost] = await listGhosts(db);
  const placement = (await getRun(db, ghost.placements.find((p) => p.routeId === routeId)!.runId))!;
  const startMs = T0 + 2 * DAY;
  const events = toEvents(simulateRun(LOOP, { speed: () => speed, startMs, seed: 41 }).fixes);
  const config: PersistedRunConfig = {
    mode: 'route',
    routeId,
    referenceRunId: placement.id,
    targetFinishSec: null,
    primary: 'baseline',
    checkpointInterval: null,
    source: 'gps',
    autoPause: false,
    opponent: 'friend',
    friend: { ghostId: ghost.ghostId, friendId: ghost.friendId, name: 'Sam', finishSec: placement.finishSec!, distance: route.geometry.length, simulated: false },
  };
  await createActiveRun(db, { id, startedAt: startMs, config });
  await appendEvents(db, id, events);
  await completeRun(db, id, computeRunProfile(route.geometry, route.climbs, placement.summary!.route!.profile, events), routeId);
}

/** Opens the page and waits until it has read the ghost and checked your routes. */
async function open() {
  await render(
    <DataProvider>
      <GhostPage />
    </DataProvider>,
  );
  await waitFor(() => expect(matchGhostToRoutes).toHaveBeenCalledTimes(1), WAIT);
  await act(async () => {
    await jest.mocked(matchGhostToRoutes).mock.results[0].value;
  });
  await screen.findByRole('button', { name: 'Delete Ghost' }, WAIT);
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const title = () => screen.getByTestId('title').props.children;

/** Answers the next alert with `answer`, and returns what it said. */
function answerAlert(answer: string | null): { title?: string; message?: string }[] {
  const said: { title?: string; message?: string }[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons?: AlertButton[]) => {
    said.push({ title: t ?? undefined, message: m ?? undefined });
    if (answer) void buttons?.find((b) => b.text === answer)?.onPress?.();
  });
  return said;
}

describe('Ghost page', () => {
  it('shows the ghost, where to race it, your races against it, and the run', async () => {
    const routeId = await riverside();
    await samGhost({ kind: 'route', routeId });
    await raceSam(routeId, 'mine', 3.6);
    const [ghost] = await listGhosts(db);
    const home = (await getRun(db, ghost.homeRunId))!;
    await open();
    expect(title()).toBe('Sam’s Ghost');
    expect(button('Race on Riverside Loop')).toBeTruthy();
    expect(button(`Race Anywhere · ${formatDistance(ghost.anywhere!.distance)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Sam’s ghost: ${formatFinish(home.summary!.route!.finishSec!)}, ${formatDayTime(ghost.startedAt)}`)).toBeTruthy();
    expect(screen.getByText('FROM SAM')).toBeTruthy();
    // where it is placed, and your race there
    expect(screen.getByText('ON YOUR ROUTES')).toBeTruthy();
    expect(button(`Riverside Loop, ${formatFinish(ghost.placements[0].finishSec)}`)).toBeTruthy();
    await screen.findByText('YOUR RACES AGAINST IT', {}, WAIT);
    const mine = (await getRun(db, 'mine'))!;
    await fireEvent.press(button(new RegExp(`^Riverside Loop, ${formatDayTime(mine.startedAt)}`)));
    expect(router.push).toHaveBeenCalledWith('/run/mine');
    // Sam's run, his kilometres, and his name
    expect(screen.getByText('RUN')).toBeTruthy();
    expect(screen.getByLabelText(`Distance, ${formatDistance(home.summary!.distance)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Average Pace, ${formatPace(home.summary!.avgPaceSecPerKm)} /km`)).toBeTruthy();
    await screen.findByText('MAP', {}, WAIT);
    expect(screen.getByText('SPLITS')).toBeTruthy();
    expect(screen.getByLabelText(`Kilometre 1, ${formatClock(home.summary!.kmSplits![0])}`)).toBeTruthy();
    expect(button('Name, Sam')).toBeTruthy();
    expect(button('Delete Ghost')).toBeTruthy();
    // never your own run's actions
    for (const hidden of ['Use as Reference', 'Export GPX', 'Send Ghost…', 'Replace Original Baseline']) expect(screen.queryByText(hidden)).toBeNull();
  }, 30_000);

  it('Race on chooses Sam on that route and goes to the Run tab', async () => {
    const routeId = await riverside();
    await samGhost({ kind: 'route', routeId });
    await open();
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    await fireEvent.press(button('Race on Riverside Loop'));
    expect(getSelection()).toMatchObject({ routeId, mode: 'route', routeGhostId: 'sam-run-1' });
    expect(router.dismissAll).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith('/');
  }, 30_000);

  it('Race Anywhere chooses Sam for Anywhere', async () => {
    await samGhost();
    await open();
    await screen.findByRole('button', { name: /^Race Anywhere/ }, WAIT);
    await fireEvent.press(button(/^Race Anywhere/));
    expect(getSelection()).toMatchObject({ mode: 'anywhere', anywhereGhostId: 'sam-run-1' });
    expect(router.navigate).toHaveBeenCalledWith('/');
  });

  it('a route recorded since the import is offered, and racing it places the ghost there', async () => {
    await samGhost();
    const routeId = await riverside();
    expect((await listGhosts(db))[0].placements).toEqual([]);
    await open();
    await screen.findByRole('button', { name: 'Race on Riverside Loop' }, WAIT);
    await fireEvent.press(button('Race on Riverside Loop'));
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith('/'), WAIT);
    expect((await listGhosts(db))[0].placements.map((p) => p.routeId)).toEqual([routeId]);
    expect(getSelection()).toMatchObject({ routeId, mode: 'route', routeGhostId: 'sam-run-1' });
    // the Run tab is shown: the page has gone
    await screen.unmount();
  }, 30_000);

  it('during a run the race buttons are off', async () => {
    await samGhost();
    mockRun.status = 'active';
    await open();
    await screen.findByText('Finish your run first.', {}, WAIT);
    expect(button(/^Race Anywhere/).props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('renames Sam', async () => {
    await samGhost();
    jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, callback) => {
      if (typeof callback === 'function') callback('Samuel');
    });
    await open();
    await screen.findByRole('button', { name: 'Name, Sam' }, WAIT);
    await fireEvent.press(button('Name, Sam'));
    await screen.findByRole('button', { name: 'Name, Samuel' }, WAIT);
    expect(title()).toBe('Samuel’s Ghost');
    expect((await listFriends(db)).map((f) => f.name)).toEqual(['Samuel']);
  });
});

describe('Ghost page: Delete Ghost', () => {
  it('asks first, deletes it, and keeps your races against it', async () => {
    const routeId = await riverside();
    await samGhost({ kind: 'route', routeId });
    await raceSam(routeId, 'mine', 3.6);
    const said = answerAlert('Delete');
    await open();
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete Ghost' }, WAIT));
    expect(said[0]).toEqual({ title: 'Delete Sam’s Ghost?', message: 'Your races against it are kept.' });
    await waitFor(() => expect(router.back).toHaveBeenCalled(), WAIT);
    expect(await listGhosts(db)).toEqual([]);
    expect((await listRuns(db, { routeId })).map((r) => r.id)).toContain('mine');
  }, 30_000);

  it('refuses during a run against it', async () => {
    await samGhost();
    mockRun.status = 'active';
    mockRun.friend = { ghostId: 'sam-run-1' };
    const said = answerAlert('Delete');
    await open();
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete Ghost' }, WAIT));
    await waitFor(() => expect(said).toHaveLength(2), WAIT);
    expect(said[1]).toEqual({ title: 'Can’t Delete This Ghost', message: 'Finish your run first.' });
    expect(await listGhosts(db)).toHaveLength(1);
    expect(router.back).not.toHaveBeenCalled();
  });

  it('refuses while it is the original run of a route made from it', async () => {
    await samGhost({ kind: 'addRoute' });
    const said = answerAlert('Delete');
    await open();
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete Ghost' }, WAIT));
    await waitFor(() => expect(said).toHaveLength(2), WAIT);
    expect(said[1]).toEqual({
      title: 'Can’t Delete This Ghost',
      message: 'Sam’s ghost is the original run of Canal Path. Make one of your runs its baseline, or delete the route, first.',
    });
    expect(await listGhosts(db)).toHaveLength(1);
  });
});

