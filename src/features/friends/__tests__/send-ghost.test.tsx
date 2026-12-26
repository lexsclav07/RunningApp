/// <reference types="node" />
/**
 * The send screen (spec §2): your name the first time, what the file holds, and Send, which saves the
 * name and opens the share sheet. Real database; the share sheet is the only fake.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import SendGhost from '@/app/send-ghost/[runId]';
import { formatDistance, formatFinish, makeRoute, parseGhostFile } from '@/core';
import { getRoute, getRun, getSettings, saveSettings, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { recordRoute } from '@/data/testing/route-fixtures';
import { shareGhostFile } from '@/services/ghost-file';
import { DataProvider } from '@/state/data-store';
import { formatDay } from '@/ui/dates';

const mockDb: { current?: SqlDb } = {};
jest.mock('@/data/expo-db', () => ({ openAppDb: async () => mockDb.current }));
const mockShared: { close?: () => void } = {};
jest.mock('@/services/ghost-file', () => ({
  // resolves when the sheet closes, whether or not anything was sent
  shareGhostFile: jest.fn(() => new Promise<void>((resolve) => (mockShared.close = resolve))),
}));
const mockParams = { runId: 'rec' };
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
const WAIT = { timeout: 10_000 };
// a test can wait up to WAIT more than once, and a full parallel run is slower than one file alone
jest.setTimeout(30_000);
const PRIVACY =
  'This file includes where you ran: your GPS track with its times, and the route. Anyone you send it to can see where and when you ran, including where you started and finished. It holds nothing else: no notes, effort or other runs. A file you’ve sent can’t be taken back.';

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  jest.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-send-screen-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mockDb.current = db;
  await recordRoute(db, makeRoute('loop', { length: 2000 }), { id: 'rec', name: 'Riverside Loop', startMs: T0 });
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

async function open() {
  await render(
    <DataProvider>
      <SendGhost />
    </DataProvider>,
  );
}

const send = () => screen.getByRole('button', { name: 'Send' });

describe('Send Ghost', () => {
  it('first send: asks your name, focused, and Send stays off while it is empty', async () => {
    await open();
    const field = await screen.findByLabelText('Your name', {}, WAIT);
    expect(screen.getByTestId('title').props.children).toBe('Send Ghost');
    expect(field.props.autoFocus).toBe(true);
    expect(screen.getByText('YOUR NAME')).toBeTruthy();
    expect(screen.getByText('Friends see this name on your ghosts. You can change it in Settings.')).toBeTruthy();
    expect(send().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(field, '   ');
    expect(send().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(field, 'Lex');
    expect(send().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('says what is sent: the route, the run, and exactly what the file reveals', async () => {
    await open();
    const route = (await getRoute(db, (await getRun(db, 'rec'))!.routeId!))!;
    const run = (await getRun(db, 'rec'))!;
    await screen.findByText(`Riverside Loop · ${formatDistance(route.geometry.length)}`, {}, WAIT);
    expect(screen.getByText(`${formatFinish(run.summary!.route!.finishSec!)} · ${formatDay(run.startedAt)}`)).toBeTruthy();
    expect(screen.getByText(PRIVACY)).toBeTruthy();
  });

  it('Send saves your name, shares the file, and closes when the sheet closes, never saying Sent', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText('Your name', {}, WAIT), ' Lex ');
    await fireEvent.press(send());
    await waitFor(() => expect(shareGhostFile).toHaveBeenCalledTimes(1), WAIT);
    expect((await getSettings(db)).senderName).toBe('Lex');
    const [fileName, text] = jest.mocked(shareGhostFile).mock.calls[0];
    expect(fileName).toBe('Lex’s ghost – Riverside Loop.ghostpace');
    const parsed = parseGhostFile(text);
    expect(parsed.ok && parsed.ghost.sender).toBe('Lex');
    expect(parsed.ok && parsed.ghost.run.id).toBe('rec');
    expect(router.back).not.toHaveBeenCalled();
    await act(async () => mockShared.close?.());
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Sent/)).toBeNull();
  });

  it('later sends: From Lex, no field', async () => {
    await saveSettings(db, { senderName: 'Lex' });
    await open();
    await screen.findByLabelText('From, Lex', {}, WAIT);
    expect(screen.queryByLabelText('Your name')).toBeNull();
    expect(send().props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(send());
    await waitFor(() => expect(shareGhostFile).toHaveBeenCalledTimes(1), WAIT);
  });

  it('Cancel sends nothing', async () => {
    await open();
    await screen.findByLabelText('Your name', {}, WAIT);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(shareGhostFile).not.toHaveBeenCalled();
  });
});
