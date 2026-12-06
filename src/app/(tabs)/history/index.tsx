import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { formatClock, formatDistance, formatPace } from '@/core';
import { WeeklyDistanceChart } from '@/features/charts/Charts';
import { WEEKS, streakText, weeklyActivity } from '@/features/runs/activity';
import { recordName, recordsFor } from '@/features/runs/records';
import { useRoutes, useRuns } from '@/state/data-store';
import { EmptyState, ListRow, ListSection, Screen, SectionHeader, Tile, TileGrid, space } from '@/ui';
import { formatDay, formatRelativeDay } from '@/ui/dates';

export default function HistoryScreen() {
  const { data: routes } = useRoutes();
  const { data: runs } = useRuns();
  // "this week" moves on whenever the tab is shown again
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => setNow(Date.now()), []));
  const withRuns = (routes ?? []).filter((r) => r.runCount > 0);
  if (routes && withRuns.length === 0) {
    return (
      <Screen>
        <EmptyState title="No Runs Yet" message="Your completed runs appear here, grouped by route, with your progress over time." />
      </Screen>
    );
  }
  const activity = weeklyActivity(runs, now);
  const records = recordsFor(runs);
  return (
    <Screen>
      {activity ? (
        <>
          <SectionHeader title={activity.sample ? 'This Week · Sample' : 'This Week'} />
          <TileGrid>
            <Tile compact label="Runs" value={String(activity.summary.thisWeek.runs)} />
            <Tile compact label="Distance" value={formatDistance(activity.summary.thisWeek.distance)} />
            <Tile compact label="Time" value={formatClock(activity.summary.thisWeek.runSec)} />
          </TileGrid>
          <ListSection
            header={`Last ${WEEKS} Weeks`}
            footer={`${streakText(activity.summary)}${activity.sample ? ' Sample runs are shown until you record your own.' : ''}`}
          >
            <View style={{ padding: space.m }}>
              <WeeklyDistanceChart weeks={activity.summary.weeks} />
            </View>
          </ListSection>
        </>
      ) : null}
      {records ? (
        <ListSection
          header={records.sample ? 'Personal Records · Sample' : 'Personal Records'}
          footer="Fastest time over each distance within any run, on any route, and your longest run."
        >
          {records.records.fastest.map((f) => (
            <ListRow
              key={f.distance}
              icon="stopwatch"
              title={recordName(f.distance)}
              subtitle={`${formatPace((f.sec / f.distance) * 1000)} /km · ${formatDay(f.startedAt)}`}
              value={formatClock(f.sec)}
              numericValue
              onPress={() => router.push(`/run/${f.runId}`)}
            />
          ))}
          {records.records.longest ? (
            <ListRow
              icon="point.topleft.down.to.point.bottomright.curvepath"
              title="Longest Run"
              subtitle={formatDay(records.records.longest.startedAt)}
              value={formatDistance(records.records.longest.distance)}
              numericValue
              onPress={() => router.push(`/run/${records.records.longest!.runId}`)}
            />
          ) : null}
        </ListSection>
      ) : null}
      <ListSection header="Routes">
        {withRuns.map((r) => (
          <ListRow
            key={r.id}
            title={r.name}
            subtitle={[`${r.runCount} run${r.runCount === 1 ? '' : 's'}`, r.lastRunAt ? formatRelativeDay(r.lastRunAt) : null, r.isSample ? 'Sample' : null]
              .filter(Boolean)
              .join(' · ')}
            value={r.bestSec !== null ? `Best ${formatClock(r.bestSec)}` : undefined}
            numericValue
            onPress={() => router.push(`/history/${r.id}`)}
          />
        ))}
      </ListSection>
    </Screen>
  );
}
