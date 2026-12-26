import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';

import { MIN_ROUTE_LENGTH, buildRouteFromRecording, formatDistance, formatFinish, possessive } from '@/core';
import { createRouteFromRun, deleteRun, getRunEvents, isFriendRun, setReferenceRun, type RouteRecord } from '@/data';
import { RunNotes } from '@/features/runs/RunNotes';
import { RunReport } from '@/features/runs/RunReport';
import { friendNameOf } from '@/features/runs/race';
import { useFriends, useMutation, useRoute, useRunRecord } from '@/state/data-store';
import { selectRoute, setRunMode } from '@/state/selection';
import { Button, ListRow, ListSection, Screen, Text, space, type as typeScale, useTheme } from '@/ui';
import { formatDay } from '@/ui/dates';

export default function Summary() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const { data: run } = useRunRecord(runId);
  const { data: route } = useRoute(run?.routeId ?? undefined);
  const { data: friends } = useFriends();
  const mutate = useMutation();
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // a save under way, or done: Done on the keyboard still works while Save Route is working, and the
  // recording can make only one route
  const saving = useRef(false);

  const done = () => router.dismissAll();
  const header = <Stack.Screen options={{ headerShown: true, title: 'Summary', headerRight: () => (run?.mode === 'record' && !run.routeId ? null : <Button variant="plain" title="Done" onPress={done} />) }} />;

  if (!run) return <Screen>{header}</Screen>;
  // a friend's ghost isn't a run of yours: it has its own page
  if (isFriendRun(run) && run.ghostId !== null) return <Redirect href={`/ghost/${run.ghostId}`} />;

  // A first recording becomes a route once named.
  if (run.mode === 'record' && !run.routeId) {
    const fallbackName = `Route · ${formatDay(run.startedAt)}`;
    const save = async () => {
      if (saving.current) return;
      saving.current = true;
      setBusy(true);
      let created: RouteRecord;
      try {
        created = await mutate(async (db) => {
          const built = buildRouteFromRecording(await getRunEvents(db, run.id), { autoPause: run.config.autoPause });
          return createRouteFromRun(db, {
            name: name.trim() || fallbackName,
            runId: run.id,
            geometry: built.geometry,
            climbs: built.climbs,
            profileSummary: built.summary,
            isSample: run.isSample,
          });
        });
      } catch (e) {
        // nothing was saved, so it can be tried again
        saving.current = false;
        setBusy(false);
        Alert.alert('Could Not Save Route', e instanceof Error ? e.message : String(e));
        return;
      }
      selectRoute(created.id);
      setRunMode('route');
      router.dismissAll();
      router.push(`/routes/${created.id}`);
    };
    const discard = () =>
      Alert.alert("Don't Save This Route?", 'The recording will be deleted.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void mutate((db) => deleteRun(db, run.id)).then(done) },
      ]);
    const summary = run.summary ? `${formatDistance(run.summary.distance)} in ${formatFinish(run.summary.runSec)}. ` : '';
    // too short to be a route (buildRouteFromRecording would refuse it): say so, rather than offer a name and
    // a Save that can only fail. Until it is deleted, the app opens it again at every launch.
    if (run.summary && run.summary.distance < MIN_ROUTE_LENGTH) {
      return (
        <Screen>
          {header}
          <View style={styles.intro}>
            <Text variant="title2" align="center">
              Too Short for a Route
            </Text>
            <Text variant="subheadline" color="secondaryLabel" align="center">
              {summary}A route needs at least {`${MIN_ROUTE_LENGTH}\u00a0m`}, so this recording can’t become your ghost.
            </Text>
          </View>
          <View style={styles.actions}>
            <Button size="large" variant="destructive" title="Delete Recording" onPress={() => void mutate((db) => deleteRun(db, run.id)).then(done)} />
          </View>
        </Screen>
      );
    }
    return (
      <Screen>
        {header}
        <View style={styles.intro}>
          <Text variant="title2" align="center">
            Name Your Route
          </Text>
          <Text variant="subheadline" color="secondaryLabel" align="center">
            {summary}
            This run becomes your ghost, and every run after races it.
          </Text>
        </View>
        <ListSection>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={fallbackName}
            placeholderTextColor={colors.tertiaryLabel}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            accessibilityLabel="Route name"
            style={[typeScale.body, styles.input, { color: colors.label }]}
          />
        </ListSection>
        <View style={styles.actions}>
          <Button size="large" title="Save Route" onPress={() => void save()} loading={busy} />
          <Button variant="plain" title="Don't Save" onPress={discard} />
        </View>
      </Screen>
    );
  }

  const isReference = route?.referenceRunId === run.id;
  const canBeReference = !!run.summary?.route?.completed && !!route && !isReference;
  const friend = friendNameOf(run, new Map((friends ?? []).map((f) => [f.id, f.name])));
  // sample runs are made up: they're never sent
  const canSend = !run.isSample;
  const send = () => router.push(`/send-ghost/${run.id}`);
  return (
    <Screen>
      {header}
      <RunReport
        run={run}
        route={route}
        underGraph={
          canSend && friend !== null ? (
            <View style={styles.send}>
              <Button variant="tinted" title={`Send ${friend} Your Ghost…`} icon="paperplane" onPress={send} />
            </View>
          ) : undefined
        }
      />
      <RunNotes key={run.id} run={run} />
      {/* your first run on a route made from his ghost took over as its reference (RunController) */}
      {isReference && friend !== null && route ? (
        <View style={styles.note}>
          <Text variant="footnote" color="secondaryLabel" align="center">
            This run is now your ghost on {route.name}. {possessive(friend)} ghost stays under Friends’ Ghosts.
          </Text>
        </View>
      ) : null}
      {canBeReference ? (
        <ListSection footer="Future runs on this route will be compared with this run. Your original baseline is kept.">
          <View style={styles.inset}>
            <Button
              variant="tinted"
              title="Use as Reference"
              onPress={() => void mutate((db) => setReferenceRun(db, route.id, run.id))}
            />
          </View>
        </ListSection>
      ) : null}
      {canSend && friend === null ? (
        <ListSection>
          <ListRow icon="paperplane" title="Send Ghost…" onPress={send} chevron={false} accent />
        </ListSection>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  send: { alignSelf: 'stretch' },
  note: { paddingHorizontal: space.xxl, paddingBottom: space.xl },
  intro: { gap: space.s, paddingHorizontal: space.xxxl, paddingVertical: space.xxl },
  input: { paddingHorizontal: space.l, minHeight: 48 },
  actions: { marginHorizontal: space.l, gap: space.s },
  inset: { padding: space.s },
});
