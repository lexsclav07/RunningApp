import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { SENDER_MAX, cleanName, formatClock, formatDistance, formatFinish, formatPace, possessive, raceResult, type GhostFile } from '@/core';
import { GhostInUseError, deleteGhost, getGhost, getRunEvents, placeGhost, renameFriend } from '@/data';
import { RunMap } from '@/features/charts/RunMap';
import { GhostHero } from '@/features/friends/GhostHero';
import { trackPoints } from '@/features/friends/track';
import { FINISH_FIRST, raceAnywhereTitle } from '@/features/friends/words';
import { RaceMark, resultText, useRaceMarkSize } from '@/features/runs/RaceMark';
import { useDb, useMutation, useQuery, useRoutes, useRunRecord, useRuns } from '@/state/data-store';
import { matchGhostToRoutes, type ImportFit } from '@/state/ghost-import';
import { selectAnywhereGhost, selectRoute, selectRouteGhost, setRunMode } from '@/state/selection';
import { useRun } from '@/state/use-run';
import { Button, EmptyState, HeaderButton, ListRow, ListSection, Screen, Text, space } from '@/ui';
import { formatDayTime } from '@/ui/dates';

/** Lets a frame draw between the routes checked. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));


/**
 * A friend's ghost (spec §11): where it can be raced, the routes of yours it is on, your races against
 * it, Sam's run itself, and looking after it (rename, delete). Opening it checks the routes you've added
 * since the import; one it fits is offered as "Race on …", which places the ghost there. Your own runs'
 * actions (verdict, records, notes, reference, GPX, Send) are not here: this is not your run.
 */
export default function GhostPage() {
  const { ghostId } = useLocalSearchParams<{ ghostId: string }>();
  const db = useDb();
  const mutate = useMutation();
  const run = useRun();
  const running = run.status === 'active';
  const { data: ghost, loading } = useQuery(`ghost:${ghostId}`, (d) => getGhost(d, ghostId));
  const { data: home } = useRunRecord(ghost?.homeRunId);
  const { data: events } = useQuery(`events:${ghost?.homeRunId}`, (d) => (ghost ? getRunEvents(d, ghost.homeRunId) : Promise.resolve(null)));
  const { data: routes } = useRoutes();
  const { data: yours } = useRuns();
  const mark = useRaceMarkSize();
  // routes added since the import that it fits, by the routes they were checked against
  const [found, setFound] = useState<{ key: string; fits: ImportFit[] } | null>(null);

  const placed = useMemo(() => new Set(ghost?.placements.map((p) => p.routeId) ?? []), [ghost]);
  // checked once the routes are known, and again only when they or its placements change
  const matchKey = ghost && events && routes ? `${ghost.ghostId}|${[...placed].sort().join(',')}|${routes.map((r) => r.id).join(',')}` : null;
  const match = useEffectEvent(async () => {
    if (!ghost || !events || !home) return [];
    const file: GhostFile = {
      version: 1,
      sender: ghost.friendName,
      run: { id: ghost.ghostId, startedAt: ghost.startedAt, finishSec: 0, autoPause: home.config.autoPause ?? false, simulated: ghost.simulated, events },
      route: null,
    };
    return matchGhostToRoutes(db, file, nextFrame, ghost.distance, placed);
  });
  // once a race is chosen the page is on its way out: placing the ghost changes nothing worth checking
  const [leaving, setLeaving] = useState(false);
  const homeReady = !!home;
  useEffect(() => {
    if (matchKey === null || !homeReady || leaving) return;
    let live = true;
    match().then(
      (fits) => live && setFound({ key: matchKey, fits }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [matchKey, homeReady, leaving]);

  const name = ghost?.friendName ?? '';
  const header = (
    <Stack.Screen options={{ title: ghost ? `${possessive(name)} Ghost` : '', headerRight: () => <HeaderButton title="Done" bold onPress={() => router.back()} /> }} />
  );
  // Sam's run comes with the ghost: until it is read, the page waits rather than shift under the reader
  if (!ghost || !home) {
    return (
      <Screen>
        {header}
        {!loading && ghost === null ? <EmptyState title="Ghost Not Found" message="This ghost is no longer here." /> : null}
      </Screen>
    );
  }

  const routeName = (id: string) => routes?.find((r) => r.id === id)?.name ?? 'Route';
  const s = home.summary;
  const time = s ? (s.route?.completed && s.route.finishSec !== null ? s.route.finishSec : s.runSec) : null;
  const extra = found?.key === matchKey ? found.fits : [];
  const races = (yours ?? []).filter((r) => r.config?.friend?.ghostId === ghost.ghostId).sort((a, b) => b.startedAt - a.startedAt);
  const track = events ? trackPoints(events) : [];
  const kms = s?.kmSplits ?? [];
  const activeGhostId = running ? (run.friend?.ghostId ?? null) : null;

  /** Goes to the Run tab, where the race just chosen is set up; nothing starts by itself. */
  const toRunTab = () => {
    setLeaving(true);
    router.dismissAll();
    router.navigate('/');
  };
  const raceOn = (routeId: string) => {
    selectRoute(routeId);
    setRunMode('route');
    selectRouteGhost(ghost.ghostId);
    toRunTab();
  };
  const placeAndRace = async (fit: ImportFit) => {
    setLeaving(true);
    try {
      await mutate((d) => placeGhost(d, ghost.ghostId, fit.routeId, fit.summary, fit.finishSec));
    } catch (e) {
      setLeaving(false);
      Alert.alert('Couldn’t Add This Route', e instanceof Error ? e.message : String(e));
      return;
    }
    raceOn(fit.routeId);
  };
  const raceAnywhere = () => {
    setRunMode('anywhere');
    selectAnywhereGhost(ghost.ghostId);
    toRunTab();
  };

  const rename = () =>
    Alert.prompt(
      'Rename Friend',
      undefined,
      (text) => {
        const clean = cleanName(text, SENDER_MAX);
        if (clean) void mutate((d) => renameFriend(d, ghost.friendId, clean));
      },
      'plain-text',
      name,
    );

  const remove = () =>
    Alert.alert(`Delete ${possessive(name)} Ghost?`, 'Your races against it are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await mutate((d) => deleteGhost(d, ghost.ghostId, activeGhostId));
          } catch (e) {
            if (e instanceof GhostInUseError) Alert.alert(e.title, e.message);
            else Alert.alert('Couldn’t Delete This Ghost', e instanceof Error ? e.message : String(e));
            return;
          }
          router.back();
        },
      },
    ]);

  const raceButtons = [
    ...ghost.placements.map((p) => ({ key: p.routeId, title: `Race on ${routeName(p.routeId)}`, onPress: () => raceOn(p.routeId) })),
    ...extra.map((f) => ({ key: f.routeId, title: `Race on ${f.routeName}`, onPress: () => void placeAndRace(f) })),
    ...(ghost.anywhere ? [{ key: 'anywhere', title: raceAnywhereTitle(ghost.anywhere.distance), onPress: raceAnywhere }] : []),
  ];

  return (
    <Screen>
      {header}
      <GhostHero time={time} detail={formatDayTime(ghost.startedAt)} name={name} simulated={ghost.simulated} isSample={ghost.isSample} />
      {raceButtons.length > 0 ? (
        <View style={styles.actions}>
          {raceButtons.map((b, i) => (
            <Button
              key={b.key}
              title={b.title}
              icon={i === 0 ? 'play.fill' : undefined}
              variant={i === 0 ? 'filled' : 'tinted'}
              disabled={running}
              onPress={b.onPress}
              accessibilityHint="Sets up the race on the Run tab"
            />
          ))}
          {running ? (
            <Text variant="footnote" color="secondaryLabel" align="center">
              {FINISH_FIRST}
            </Text>
          ) : null}
        </View>
      ) : null}

      {ghost.placements.length > 0 ? (
        <ListSection header="On Your Routes">
          {ghost.placements.map((p) => (
            <ListRow
              key={p.routeId}
              title={routeName(p.routeId)}
              value={formatFinish(p.finishSec)}
              numericValue
              onPress={() => {
                router.dismissAll();
                router.push(`/routes/${p.routeId}`);
              }}
            />
          ))}
        </ListSection>
      ) : null}

      {races.length > 0 ? (
        <ListSection header="Your Races Against It">
          {races.map((r) => {
            const result = raceResult(r);
            return (
              <ListRow
                key={r.id}
                title={r.routeId ? routeName(r.routeId) : `Anywhere · ${formatDistance(r.config.friend?.distance ?? 0)}`}
                subtitle={formatDayTime(r.startedAt)}
                value={r.finishSec !== null ? formatFinish(r.finishSec) : undefined}
                numericValue
                accessory={
                  <View style={{ width: mark.width }}>
                    <RaceMark run={r} friend={name} />
                  </View>
                }
                accessoryLabel={result ? resultText(result, name) : undefined}
                onPress={() => router.push(`/run/${r.id}`)}
              />
            );
          })}
        </ListSection>
      ) : null}

      {s ? (
        <ListSection header="Run">
          <ListRow title="Distance" value={formatDistance(s.distance)} numericValue />
          <ListRow title="Average Pace" value={`${formatPace(s.avgPaceSecPerKm)} /km`} numericValue />
          <ListRow title="Moving Time" value={formatClock(s.movingSec)} numericValue />
          {s.elevation ? <ListRow title="Elevation Gain" value={`${Math.round(s.elevation.gain)} m`} numericValue /> : null}
        </ListSection>
      ) : null}

      {track.length > 1 ? (
        <ListSection header="Map" footer="Map tiles need an internet connection.">
          <View style={styles.map}>
            <RunMap points={track} series={[]} kind={null} />
          </View>
        </ListSection>
      ) : null}

      {kms.length > 0 ? (
        <ListSection header="Splits" footer={`${possessive(name)} time for each kilometre.`}>
          {kms.map((sec, i) => (
            <ListRow key={i} title={`Kilometre ${i + 1}`} value={formatClock(sec)} numericValue />
          ))}
        </ListSection>
      ) : null}

      <ListSection header="Friend">
        <ListRow title="Name" value={name} onPress={rename} />
      </ListSection>
      <ListSection>
        <ListRow icon="trash" title="Delete Ghost" onPress={remove} chevron={false} destructive />
      </ListSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { paddingHorizontal: space.l, paddingBottom: space.xl, gap: space.s },
  map: { padding: space.m },
});
