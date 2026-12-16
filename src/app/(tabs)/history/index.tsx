import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { formatClock, formatDistance, formatFinish, formatPace } from '@/core';
import type { RunRecord } from '@/data';
import { WeeklyDistanceChart } from '@/features/charts/Charts';
import { WEEKS, streakText, weeklyActivity } from '@/features/runs/activity';
import { facts, sampleTag } from '@/features/runs/facts';
import { ghostRecordFor, recordText } from '@/features/runs/race';
import { recordName, recordsFor } from '@/features/runs/records';
import { useRoutes, useRuns } from '@/state/data-store';
import { EmptyState, GhostMark, ListRow, ListSection, Screen, SectionHeader, Tile, TileGrid, space } from '@/ui';
import { formatDay, formatRelativeDay } from '@/ui/dates';

/** "15.4 km" for a week: with two decimals it would shrink to fit its tile. */
const weekDistance = (m: number) => (Math.round(m) < 1000 ? formatDistance(m) : `${(m / 1000).toFixed(1)} km`);

export default function HistoryScreen() {
  const { data: routes } = useRoutes();
  const { data: runs } = useRuns();
  // "this week" moves on whenever the tab is shown again
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => setNow(Date.now()), []));
  if (!routes || !runs) return <Screen>{null}</Screen>;
  const withRuns = routes.filter((r) => r.runCount > 0);
  if (withRuns.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon={<GhostMark size={64} />}
          title="No Runs Yet"
          message="Your runs appear here by route, with your wins and losses against your ghost."
        />
      </Screen>
    );
  }
  const activity = weeklyActivity(runs, now);
  const records = recordsFor(runs);
  const byRoute = new Map<string, RunRecord[]>();
  for (const run of runs) {
    if (!run.routeId) continue;
    const list = byRoute.get(run.routeId);
    if (list) list.push(run);
    else byRoute.set(run.routeId, [run]);
  }
  const ghosts = withRuns.map((r) => ghostRecordFor(r.isSample, byRoute.get(r.id) ?? []));
  return (
    <Screen>
      <ListSection header="Routes" footer={`Your best time on each route${ghosts.some((g) => g) ? ', and your wins and losses against its ghost' : ''}.`}>
        {withRuns.map((r, i) => {
          const ghost = ghosts[i];
          return (
            <ListRow
              key={r.id}
              title={r.name}
              subtitle={facts(
                `${r.runCount} run${r.runCount === 1 ? '' : 's'}`,
                ghost ? `Ghost ${recordText(ghost)}` : null,
                r.lastRunAt ? formatRelativeDay(r.lastRunAt) : null,
                sampleTag(r),
              )}
              value={r.bestSec !== null ? formatFinish(r.bestSec) : undefined}
              numericValue
              onPress={() => router.push(`/history/${r.id}`)}
            />
          );
        })}
      </ListSection>
      {activity ? (
        <>
          <SectionHeader title={activity.sample ? 'This Week · Sample' : 'This Week'} />
          <TileGrid>
            <Tile compact label="Runs" value={String(activity.summary.thisWeek.runs)} />
            <Tile compact label="Distance" value={weekDistance(activity.summary.thisWeek.distance)} />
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
              // the 1 km record is its own pace
              subtitle={facts(f.distance === 1000 ? null : `${formatPace((f.sec / f.distance) * 1000)} /km`, formatDay(f.startedAt))}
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
    </Screen>
  );
}
