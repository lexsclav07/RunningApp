import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { formatDistance, formatFinish } from '@/core';
import { facts, sampleTag } from '@/features/runs/facts';
import { useRoutes } from '@/state/data-store';
import { setRunMode } from '@/state/selection';
import { Button, EmptyState, GhostMark, ListRow, ListSection, Screen, space } from '@/ui';
import { formatRelativeDay } from '@/ui/dates';
import { useNow } from '@/ui/use-now';

/** Opens the Run tab set to record a new route. */
function recordNewRoute() {
  setRunMode('record');
  router.navigate('/');
}

export default function RoutesScreen() {
  const { data: routes } = useRoutes();
  // "today" moves on when the tab is shown again, and when the app comes back to it
  const now = useNow();
  if (routes && routes.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon={<GhostMark size={64} />}
          title="No Routes Yet"
          message="Record a route on your first run. Each route keeps its own ghost and history."
          action={<Button size="large" title="Record a Route" icon="record.circle" onPress={recordNewRoute} />}
        />
      </Screen>
    );
  }
  return (
    <Screen>
      <ListSection>
        {(routes ?? []).map((r) => (
          <ListRow
            key={r.id}
            title={r.name}
            subtitle={facts(
              formatDistance(r.length),
              r.elevationGain !== null ? `↑ ${Math.round(r.elevationGain)} m` : null,
              r.lastRunAt ? formatRelativeDay(r.lastRunAt, now) : null,
              sampleTag(r),
            )}
            value={r.bestSec !== null ? formatFinish(r.bestSec) : undefined}
            numericValue
            onPress={() => router.push(`/routes/${r.id}`)}
          />
        ))}
      </ListSection>
      <View style={styles.add}>
        <Button variant="tinted" title="Record New Route" icon="plus" onPress={recordNewRoute} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ add: { marginHorizontal: space.l } });
