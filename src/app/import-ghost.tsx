import { Stack, router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { SENDER_MAX, cleanName, formatDistance, formatPace, possessive, type ParsedGhost } from '@/core';
import { getGhost, listFriends, renameFriend, sentKeyFor } from '@/data';
import { RouteShape } from '@/features/charts/Charts';
import { GhostHero } from '@/features/friends/GhostHero';
import { trackPoints } from '@/features/friends/track';
import { CANT_OPEN, FINISH_FIRST, importErrorText, importExplanation, raceAnywhereTitle, timeNoteText } from '@/features/friends/words';
import { readGhostFile } from '@/services/ghost-file';
import { useDb, useMutation } from '@/state/data-store';
import { commitImport, planImport, type ImportChoice, type ImportError, type ImportPlan } from '@/state/ghost-import';
import { queuedGhosts, takeIncomingGhost } from '@/state/incoming-ghost';
import { selectAnywhereGhost, selectRoute, selectRouteGhost, setRunMode } from '@/state/selection';
import { useRun } from '@/state/use-run';
import { Button, EmptyState, HeaderButton, ListRow, ListSection, Screen, Text, space } from '@/ui';
import { formatDay, formatShortDay } from '@/ui/dates';

type Parsed = Extract<ParsedGhost, { ok: true }>;
type Ready = Extract<ImportPlan, { kind: 'ready' }>;
type ImportView =
  | { phase: 'reading' }
  | { phase: 'checking'; parsed: Parsed; friendName: string }
  | { phase: 'ready'; plan: Ready; friendName: string }
  | { phase: 'own' }
  | { phase: 'error'; error: ImportError; distance?: number };

/** Lets a frame draw between the routes checked, so the spinner turns. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** "Canal Path · 5.14 km · Tue 3 Dec": what Sam ran, on his route when the file has one. */
function ranText(parsed: Parsed): string {
  const { ghost, recording } = parsed;
  return [ghost.route?.name, formatDistance(ghost.route?.geometry.length ?? recording.distance), formatDay(ghost.run.startedAt)]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A friend's ghost file, opened from Mail, Messages, AirDrop or Files, or picked in Settings (spec §4). It
 * shows what came in and what it can race, and stores nothing until Add or a race button: Cancel adds
 * nothing. A race button adds the ghost, chooses it on the Run tab and goes there; nothing starts by
 * itself. Files wait in a queue (state/incoming-ghost.ts); when one is done the next opens here.
 */
export default function ImportGhost() {
  const db = useDb();
  const mutate = useMutation();
  const running = useRun().status === 'active';
  // which queued file this is: the next one opens in place
  const [file, setFile] = useState(0);
  const [view, setView] = useState<ImportView>({ phase: 'reading' });
  const [renamed, setRenamed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const uri = takeIncomingGhost();
    const load = async (): Promise<ImportView> => {
      if (uri === null) return { phase: 'error', error: 'gone' };
      const read = await readGhostFile(uri);
      if (!read.ok) return { phase: 'error', error: read.error };
      // a friend you renamed keeps that name: their later files join them by the name they send
      const friends = await listFriends(db);
      const known = (sender: string) => friends.find((f) => f.sentKey === sentKeyFor(sender))?.name ?? sender;
      const plan = await planImport(db, read.text, nextFrame, (parsed) => {
        if (live) setView({ phase: 'checking', parsed, friendName: known(parsed.ghost.sender) });
      });
      if (plan.kind === 'error') return { phase: 'error', error: plan.error, distance: plan.distance };
      if (plan.kind === 'own') return { phase: 'own' };
      return { phase: 'ready', plan, friendName: plan.existing?.friendName ?? known(plan.parsed.ghost.sender) };
    };
    load().then(
      (v) => live && setView(v),
      () => live && setView({ phase: 'error', error: 'damaged' }),
    );
    return () => {
      live = false;
    };
  }, [db, file]);

  /** This file is done: the next one waiting opens here, else the screen closes. */
  const next = () => {
    if (queuedGhosts().length === 0) {
      router.back();
      return;
    }
    setView({ phase: 'reading' });
    setRenamed(null);
    setFile((n) => n + 1);
  };

  const commit = async (choice: ImportChoice) => {
    if (view.phase !== 'ready' || busy) return;
    setBusy(true);
    let added: { ghostId: string; routeId: string | null };
    try {
      added = await mutate(async (d) => {
        const out = await commitImport(d, view.plan, choice);
        if (renamed !== null) {
          const ghost = await getGhost(d, out.ghostId);
          if (ghost) await renameFriend(d, ghost.friendId, renamed);
        }
        return out;
      });
    } catch (e) {
      setBusy(false);
      Alert.alert('Couldn’t Add This Ghost', e instanceof Error ? e.message : String(e));
      return;
    }
    setBusy(false);
    if (choice.kind === 'add') {
      next();
      return;
    }
    if (added.routeId !== null) {
      selectRoute(added.routeId);
      setRunMode('route');
      selectRouteGhost(added.ghostId);
    } else {
      setRunMode('anywhere');
      selectAnywhereGhost(added.ghostId);
    }
    router.dismissAll();
    router.navigate('/');
  };

  const name = view.phase === 'checking' || view.phase === 'ready' ? (renamed ?? view.friendName) : '';
  const parsed = view.phase === 'checking' ? view.parsed : view.phase === 'ready' ? view.plan.parsed : null;
  const track = useMemo(() => (parsed ? trackPoints(parsed.ghost.run.events) : []), [parsed]);

  const existing = view.phase === 'ready' ? view.plan.existing : null;
  const header = (
    <Stack.Screen
      options={{
        title: parsed ? `${possessive(name)} Ghost` : '',
        headerLeft: view.phase === 'reading' || view.phase === 'checking' || (view.phase === 'ready' && !existing) ? () => <HeaderButton title="Cancel" disabled={busy} onPress={next} /> : undefined,
        headerRight:
          view.phase === 'checking' || (view.phase === 'ready' && !existing)
            ? () => <HeaderButton title="Add" bold disabled={view.phase !== 'ready' || busy} onPress={() => void commit({ kind: 'add' })} />
            : view.phase === 'ready'
              ? () => <HeaderButton title="Done" bold onPress={next} />
              : undefined,
      }}
    />
  );

  if (view.phase === 'error' || view.phase === 'own') {
    return (
      <Screen>
        {header}
        <EmptyState
          title={view.phase === 'own' ? 'Your Own Run' : CANT_OPEN}
          message={view.phase === 'own' ? 'This is your own run. Race it from your runs.' : importErrorText(view.error, view.distance)}
          action={<Button variant="tinted" title="Close" onPress={next} />}
        />
      </Screen>
    );
  }
  if (view.phase === 'reading' || !parsed) {
    return (
      <Screen>
        {header}
        <ActivityIndicator style={styles.reading} />
      </Screen>
    );
  }

  const { ghost, recording, ownFit } = parsed;
  const plan = view.phase === 'ready' ? view.plan : null;
  // the time you race: Sam's, measured on your route when it fits one
  const time = plan?.fits[0]?.finishSec ?? ownFit?.finishSec ?? ghost.run.finishSec;
  const races: { key: string; title: string; icon: 'play.fill' | 'plus' | 'figure.run'; choice: ImportChoice }[] = plan
    ? [
        ...plan.fits.map((f) => ({ key: f.routeId, title: `Race on ${f.routeName}`, icon: 'play.fill' as const, choice: { kind: 'route' as const, routeId: f.routeId } })),
        ...(plan.canAddRoute && ghost.route ? [{ key: 'addRoute', title: `Add “${ghost.route.name}” as a Route`, icon: 'plus' as const, choice: { kind: 'addRoute' as const } }] : []),
        ...(plan.anywhere ? [{ key: 'anywhere', title: raceAnywhereTitle(plan.anywhere.distance), icon: 'figure.run' as const, choice: { kind: 'anywhere' as const } }] : []),
      ]
    : [];
  const explanation = plan
    ? importExplanation(name, { fits: plan.fits.map((f) => f.routeName), canAddRoute: plan.canAddRoute && !!ghost.route, anywhere: plan.anywhere?.distance ?? null })
    : '';

  const rename = () =>
    Alert.prompt(
      'Rename Friend',
      undefined,
      (text) => {
        const clean = cleanName(text, SENDER_MAX);
        if (!clean) return;
        // a ghost already here has its friend stored: renamed now; a new one is renamed when it is added
        if (existing) void mutate((d) => renameFriend(d, existing.friendId, clean)).then(() => setRenamed(clean));
        else setRenamed(clean);
      },
      'plain-text',
      name,
    );

  return (
    <Screen>
      {header}
      <GhostHero time={time} detail={ranText(parsed)} name={name} simulated={ghost.run.simulated} />
      {plan ? (
        <View style={styles.actions}>
          {races.map((r, i) => (
            <Button
              key={r.key}
              title={r.title}
              icon={r.icon}
              variant={i === 0 ? 'filled' : 'tinted'}
              disabled={running || busy}
              onPress={() => void commit(r.choice)}
              accessibilityHint="Adds the ghost and sets up the race on the Run tab"
            />
          ))}
          {running && races.length > 0 ? (
            <Text variant="footnote" color="secondaryLabel" align="center">
              {FINISH_FIRST}
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={styles.checking} accessible accessibilityLabel="Checking your routes…">
          <ActivityIndicator />
          <Text variant="subheadline" color="secondaryLabel">
            Checking your routes…
          </Text>
        </View>
      )}
      {plan ? (
        <View style={styles.notes}>
          {explanation ? (
            <Text variant="subheadline" color="secondaryLabel">
              {explanation}
            </Text>
          ) : null}
          {plan.timeNote !== null ? (
            <Text variant="subheadline" color="secondaryLabel" numeric>
              {timeNoteText(name, ghost.run.finishSec)}
            </Text>
          ) : null}
          {ghost.run.simulated ? (
            <Text variant="subheadline" color="secondaryLabel">
              {`${name} made this run with simulated GPS.`}
            </Text>
          ) : null}
          {existing ? (
            <Text variant="subheadline" color="secondaryLabel">
              {`You added this ghost on ${formatShortDay(existing.addedAt)}.`}
            </Text>
          ) : null}
        </View>
      ) : null}
      <ListSection header="Friend">
        <ListRow title="Name" value={name} onPress={rename} disabled={busy} />
      </ListSection>
      <ListSection header={`${possessive(name)} Run`}>
        <View style={styles.run}>
          <View style={styles.shape}>
            <RouteShape points={track} height={72} accessibilityLabel={`${possessive(name)} track. Filled dot marks the start, ring marks the finish.`} />
          </View>
          <Text variant="body" numeric style={styles.runText}>
            {`${formatDistance(recording.distance)} · ${formatPace(recording.avgPaceSecPerKm)} /km`}
          </Text>
        </View>
      </ListSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  reading: { marginTop: space.huge },
  actions: { paddingHorizontal: space.l, gap: space.s },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, paddingVertical: space.l },
  notes: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.xl, gap: space.s },
  run: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.m, paddingVertical: space.xs },
  shape: { width: 96 },
  runText: { flex: 1 },
});
