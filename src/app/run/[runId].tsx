import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, View } from 'react-native';

import { deleteRun, isFriendRun, replaceBaseline, setReferenceRun } from '@/data';
import { RunNotes } from '@/features/runs/RunNotes';
import { RunReport } from '@/features/runs/RunReport';
import { shareRunGpx } from '@/services/export';
import { useMutation, useRoute, useRunRecord } from '@/state/data-store';
import { Button, ListRow, ListSection, Screen, space } from '@/ui';
import { formatDay } from '@/ui/dates';

/** One completed run, with the explicit reference/baseline actions. */
export default function RunDetail() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const { data: run } = useRunRecord(runId);
  const { data: route } = useRoute(run?.routeId ?? undefined);
  const mutate = useMutation();
  const header = <Stack.Screen options={{ headerShown: true, title: run && route !== undefined ? (route?.name ?? formatDay(run.startedAt)) : 'Run', headerRight: () => <Button variant="plain" title="Done" onPress={() => router.back()} /> }} />;
  if (!run) return <Screen>{header}</Screen>;
  // a friend's ghost isn't a run of yours: it has its own page
  if (isFriendRun(run) && run.ghostId !== null) return <Redirect href={`/ghost/${run.ghostId}`} />;

  const completed = !!run.summary?.route?.completed;
  const isReference = route?.referenceRunId === run.id;
  const isBaseline = route?.baselineRunId === run.id;
  const fail = (e: unknown) => Alert.alert('Not Possible', e instanceof Error ? e.message : String(e));

  const useAsReference = () => route && void mutate((db) => setReferenceRun(db, route.id, run.id)).catch(fail);
  const makeBaseline = () =>
    route &&
    Alert.alert('Replace the Original Baseline?', 'History will measure your change from this run instead. Your runs are not deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => void mutate((db) => replaceBaseline(db, route.id, run.id)).catch(fail) },
    ]);
  // what keeps the run, and what another run's page offers to free it
  const kept = [isReference && 'reference', isBaseline && 'original baseline'].filter(Boolean).join(' and ');
  const freeWith = [isReference && 'Use as Reference', isBaseline && 'Replace Original Baseline'].filter(Boolean).join(' and ');
  const remove = () =>
    Alert.alert('Delete This Run?', kept ? `This is the route’s ${kept}. To delete it, open another run and choose ${freeWith} first.` : 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      ...(kept
        ? []
        : [
            {
              text: 'Delete',
              style: 'destructive' as const,
              onPress: async () => {
                await mutate((db) => deleteRun(db, run.id));
                router.back();
              },
            },
          ]),
    ]);

  return (
    <Screen>
      {header}
      <RunReport run={run} route={route} />
      <RunNotes key={run.id} run={run} />
      {route ? (
        <ListSection footer={completed ? undefined : 'Only a run that completed the whole route can be a reference.'}>
          {isReference ? (
            <ListRow icon="checkmark.circle.fill" title="Current Reference" />
          ) : (
            <ListRow icon="scope" title="Use as Reference" onPress={useAsReference} chevron={false} accent disabled={!completed} />
          )}
          {isBaseline ? (
            <ListRow icon="flag.checkered" title="Original Baseline" />
          ) : (
            <ListRow icon="flag.checkered" title="Replace Original Baseline" onPress={makeBaseline} chevron={false} accent disabled={!completed} />
          )}
        </ListSection>
      ) : null}
      <ListSection>
        {/* sample runs are made up: they're never sent */}
        {run.isSample ? null : <ListRow icon="paperplane" title="Send Ghost…" onPress={() => router.push(`/send-ghost/${run.id}`)} chevron={false} accent />}
        <ListRow
          icon="square.and.arrow.up"
          title="Export GPX"
          onPress={() => void mutate((db) => shareRunGpx(db, run.id, `${route?.name ?? 'Run'} ${formatDay(run.startedAt)}`)).catch(fail)}
          chevron={false}
          accent
        />
        <ListRow icon="trash" title="Delete Run" onPress={remove} chevron={false} destructive />
      </ListSection>
      <View style={styles.pad} />
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { height: space.l } });
