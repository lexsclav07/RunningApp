import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, Platform, Share, StyleSheet, View } from 'react-native';

import { UNNAMED_SENDER, formatDistance, formatFinish, possessive, targetFinishOrNull } from '@/core';
import { deleteRoute, duplicateRoute, isFriendRun, renameRoute, type RunRecord } from '@/data';
import { ElevationProfile, RouteShape } from '@/features/charts/Charts';
import { shareRouteGpx } from '@/services/export';
import { countedRuns } from '@/state/counted-runs';
import { useFriends, useGhosts, useMutation, useRoute, useRunRecord, useRuns } from '@/state/data-store';
import { selectRoute, setRunMode } from '@/state/selection';
import { startLinkFor } from '@/state/start-link';
import { Button, ListRow, ListSection, Screen, space } from '@/ui';
import { formatDayTime, formatShortDay } from '@/ui/dates';

export default function RouteDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: route } = useRoute(id);
  const { data: runs } = useRuns(id);
  // by id: on a route made from a friend's ghost they're his rows, which a list of your runs leaves out
  const { data: reference } = useRunRecord(route?.referenceRunId);
  const { data: baseline } = useRunRecord(route?.baselineRunId);
  const { data: ghosts } = useGhosts();
  const { data: friends } = useFriends();
  const mutate = useMutation();

  if (!route) return <Screen>{null}</Screen>;
  const onRoute = (ghosts ?? []).flatMap((g) => g.placements.filter((p) => p.routeId === route.id).map((p) => ({ ghost: g, finishSec: p.finishSec })));
  /** A friend's row: "Sam’s ghost", by the name he has now. */
  const friendsGhost = (r: RunRecord) => `${possessive(friends?.find((f) => f.id === r.friendId)?.name ?? onRoute.find((g) => g.ghost.ghostId === r.ghostId)?.ghost.friendName ?? UNNAMED_SENDER)} ghost`;
  /** The reference or baseline row: what it is, and where it opens. */
  const pacingRow = (r: RunRecord | null | undefined) =>
    !r
      ? { subtitle: undefined, onPress: undefined }
      : isFriendRun(r) && r.ghostId !== null
        ? { subtitle: friendsGhost(r), onPress: () => router.push(`/ghost/${r.ghostId}`) }
        : { subtitle: formatDayTime(r.startedAt), onPress: () => router.push(`/run/${r.id}`) };
  const refFinish = reference?.finishSec ?? null;
  const target = route.target && refFinish !== null ? targetFinishOrNull(refFinish, route.target) : null;
  // over the runs that count toward bests (no simulated run on a real route), as on the Routes list
  const best = countedRuns(route, runs ?? []).reduce<number | null>((m, r) => (r.finishSec !== null && (m === null || r.finishSec < m) ? r.finishSec : m), null);

  const rename = () => {
    if (Platform.OS !== 'ios') return;
    Alert.prompt('Rename Route', undefined, (text) => text && void mutate((db) => renameRoute(db, route.id, text)), 'plain-text', route.name);
  };
  const duplicate = async () => {
    const copy = await mutate((db) => duplicateRoute(db, route.id, `${route.name} copy`));
    router.push(`/routes/${copy.id}`);
  };
  const remove = () =>
    Alert.alert(
      `Delete “${route.name}”?`,
      `The route and all of its runs will be deleted. This cannot be undone.${onRoute.length > 0 ? ' Friends’ ghosts stay under History › Friends.' : ''}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await mutate((db) => deleteRoute(db, route.id));
            router.back();
          },
        },
      ],
    );
  const exportGpx = () =>
    void mutate((db) => shareRouteGpx(db, route)).catch((e: unknown) => Alert.alert('Export Failed', e instanceof Error ? e.message : String(e)));
  // a link that starts this route from the Shortcuts app, a Home Screen icon or the Action button
  const addToShortcuts = () => {
    const link = startLinkFor(route.name);
    Alert.alert(
      'Start This Route from Shortcuts',
      `In the Shortcuts app, make a shortcut with the “Open URLs” action and this link:\n\n${link}\n\nRun it from the Action button, a Home Screen icon or Siri to start a run here, with your countdown. If you rename the route, update the link.`,
      [
        { text: 'Done', style: 'cancel' },
        { text: 'Share Link…', onPress: () => void Share.share({ message: link }) },
      ],
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: route.name, headerLargeTitleEnabled: false }} />
      <ListSection>
        <View style={styles.chart}>
          <RouteShape points={route.geometry.points} />
        </View>
      </ListSection>
      <ListSection
        header="Elevation"
        footer={route.geometry.elevationReliable ? undefined : 'GPS altitude was too noisy on the recording to draw a profile. Pacing still uses your recorded timing, so hills are compared fairly.'}
      >
        {route.geometry.elevationReliable ? (
          <View style={styles.chart}>
            <ElevationProfile points={route.geometry.points} climbs={route.climbs} />
          </View>
        ) : (
          <ListRow title="Elevation" value="Unavailable" />
        )}
      </ListSection>

      <ListSection header="Route">
        <ListRow title="Distance" value={formatDistance(route.geometry.length)} numericValue />
        {route.elevationGain !== null ? <ListRow title="Elevation Gain" value={`${Math.round(route.elevationGain)} m`} numericValue /> : null}
        {route.climbs.length > 0 ? <ListRow title="Climbs" value={String(route.climbs.length)} numericValue /> : null}
        <ListRow title="Loop" value={route.geometry.isLoop ? 'Yes' : 'No'} />
        <ListRow title="Best Time" value={best !== null ? formatFinish(best) : '—'} numericValue />
      </ListSection>

      <ListSection header="Pacing" footer="Change the reference from a run's page. The original baseline only changes if you replace it there.">
        <ListRow title="Reference" {...pacingRow(reference)} value={refFinish !== null ? formatFinish(refFinish) : '—'} numericValue />
        <ListRow title="Original Baseline" {...pacingRow(baseline)} value={baseline?.finishSec != null ? formatFinish(baseline.finishSec) : '—'} numericValue />
        <ListRow
          title="Ghost Target"
          subtitle={target !== null && route.target?.negativeSplitPercent ? `${route.target.negativeSplitPercent}% negative split` : undefined}
          value={target !== null ? formatFinish(target) : 'None'}
          numericValue
          onPress={() => router.push({ pathname: '/target', params: { routeId: route.id } })}
        />
      </ListSection>

      <ListSection header={`Runs (${runs?.length ?? 0})`}>
        {(runs ?? []).map((r) => (
          <ListRow
            key={r.id}
            title={formatDayTime(r.startedAt)}
            subtitle={[r.id === route.referenceRunId ? 'Reference' : null, r.id === route.baselineRunId ? 'Baseline' : null, r.source === 'simulated' ? 'Simulated' : null]
              .filter(Boolean)
              .join(' · ') || undefined}
            value={r.finishSec !== null ? formatFinish(r.finishSec) : 'DNF'}
            numericValue
            onPress={() => router.push(`/run/${r.id}`)}
          />
        ))}
      </ListSection>
      {onRoute.length > 0 ? (
        <ListSection header="Friends’ Ghosts">
          {onRoute.map(({ ghost, finishSec }) => (
            <ListRow
              key={ghost.ghostId}
              icon="person.fill"
              title={ghost.friendName}
              subtitle={formatShortDay(ghost.startedAt)}
              value={formatFinish(finishSec)}
              numericValue
              onPress={() => router.push(`/ghost/${ghost.ghostId}`)}
            />
          ))}
        </ListSection>
      ) : null}

      <View style={styles.primary}>
        <Button
          size="large"
          title="Run This Route"
          icon="play.fill"
          onPress={() => {
            selectRoute(route.id);
            setRunMode('route');
            router.navigate('/');
          }}
        />
      </View>
      <ListSection>
        {Platform.OS === 'ios' ? <ListRow icon="pencil" title="Rename" onPress={rename} chevron={false} accent /> : null}
        <ListRow icon="plus.square.on.square" title="Duplicate" onPress={() => void duplicate()} chevron={false} accent />
        <ListRow icon="square.and.arrow.up" title="Export GPX" onPress={exportGpx} chevron={false} accent />
        <ListRow icon="square.2.layers.3d" title="Add to Shortcuts…" onPress={addToShortcuts} chevron={false} accent />
        <ListRow icon="trash" title="Delete Route" onPress={remove} chevron={false} destructive />
      </ListSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chart: { padding: space.m },
  primary: { marginHorizontal: space.l, marginBottom: space.xxl },
});
