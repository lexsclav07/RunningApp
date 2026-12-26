import { router } from 'expo-router';
import { View } from 'react-native';

import { UNNAMED_SENDER, formatClock, formatDistance, formatFinish, formatPace } from '@/core';
import { isFriendRace, type FriendRecord, type GhostItem, type RunRecord } from '@/data';
import { WeeklyDistanceChart } from '@/features/charts/Charts';
import { WEEKS, streakText, weeklyActivity } from '@/features/runs/activity';
import { facts, sampleTag } from '@/features/runs/facts';
import { friendNameOf, friendRecordFor, ghostRecordFor, recordText } from '@/features/runs/race';
import { recordName, recordsFor } from '@/features/runs/records';
import { useFriends, useGhosts, useRoutes, useRuns } from '@/state/data-store';
import { EmptyState, GhostMark, ListRow, ListSection, Screen, SectionHeader, Tile, TileGrid, space } from '@/ui';
import { formatDay, formatRelativeDay } from '@/ui/dates';
import { useNow } from '@/ui/use-now';

/** "15.4 km" for a week: with two decimals it would shrink to fit its tile. */
const weekDistance = (m: number) => (Math.round(m) < 1000 ? formatDistance(m) : `${(m / 1000).toFixed(1)} km`);

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

interface FriendRow {
  id: string;
  name: string;
  races: RunRecord[];
  ghosts: number;
  /** Every ghost of theirs is sample data: the sample friend. */
  sample: boolean;
  record: { won: number; lost: number } | null;
  lastRaceAt: number | null;
}

/**
 * Each friend with a ghost here or a race of yours against one: your races (newest first), their ghosts and
 * your record. The friend you raced last comes first, then those not raced yet, by name. A friend who has
 * gone keeps the name his races were run under.
 */
function friendRows(friends: readonly FriendRecord[], ghosts: readonly GhostItem[], runs: readonly RunRecord[]): FriendRow[] {
  const names = new Map(friends.map((f) => [f.id, f.name]));
  const ids = new Set([...ghosts.map((g) => g.friendId), ...runs.flatMap((r) => (r.config?.friend ? [r.config.friend.friendId] : []))]);
  const rows = [...ids].map((id): FriendRow => {
    const races = runs.filter((r) => r.config?.friend?.friendId === id);
    const theirs = ghosts.filter((g) => g.friendId === id);
    return {
      id,
      name: names.get(id) ?? (races[0] ? friendNameOf(races[0], names) : null) ?? ghosts.find((g) => g.friendId === id)?.friendName ?? UNNAMED_SENDER,
      races,
      ghosts: theirs.length,
      sample: theirs.length > 0 && theirs.every((g) => g.isSample),
      record: friendRecordFor(runs, id),
      lastRaceAt: races.reduce<number | null>((m, r) => (m === null || r.startedAt > m ? r.startedAt : m), null),
    };
  });
  return rows.sort((a, b) => (b.lastRaceAt ?? -Infinity) - (a.lastRaceAt ?? -Infinity) || a.name.localeCompare(b.name));
}

export default function HistoryScreen() {
  const { data: routes } = useRoutes();
  const { data: runs } = useRuns();
  const { data: friends } = useFriends();
  const { data: ghosts } = useGhosts();
  // "this week" and "today" move on when the tab is shown again, and when the app comes back to it
  const now = useNow();
  if (!routes || !runs || !friends || !ghosts) return <Screen>{null}</Screen>;
  const withRuns = routes.filter((r) => r.runCount > 0);
  // a race anywhere has no route, and every one is against a friend
  const raced = runs.some((r) => isFriendRace(r) || r.mode === 'distance');
  if (withRuns.length === 0 && !raced) {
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
  const routeGhosts = withRuns.map((r) => ghostRecordFor(r.isSample, byRoute.get(r.id) ?? []));
  const people = friendRows(friends, ghosts, runs);
  return (
    <Screen>
      {withRuns.length > 0 ? (
        <ListSection
          header="Routes"
          footer={`Your best time on each route${routeGhosts.some((g) => g) ? ', and your wins and losses against its ghost' : ''}.`}
        >
          {withRuns.map((r, i) => {
            const ghost = routeGhosts[i];
            return (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={facts(
                  `${r.runCount} run${r.runCount === 1 ? '' : 's'}`,
                  ghost ? `Ghost ${recordText(ghost)}` : null,
                  r.lastRunAt ? formatRelativeDay(r.lastRunAt, now) : null,
                  sampleTag(r),
                )}
                value={r.bestSec !== null ? formatFinish(r.bestSec) : undefined}
                numericValue
                onPress={() => router.push(`/history/${r.id}`)}
              />
            );
          })}
        </ListSection>
      ) : null}
      {people.length > 0 ? (
        <ListSection header="Friends" footer="Your wins and losses against each friend’s ghosts, on routes and anywhere.">
          {people.map((f) => (
            <ListRow
              key={f.id}
              icon="person.fill"
              title={f.name}
              subtitle={
                f.races.length > 0
                  ? facts(
                      plural(f.races.length, 'race'),
                      f.record ? recordText(f.record) : null,
                      f.lastRaceAt !== null ? formatRelativeDay(f.lastRaceAt, now) : null,
                      sampleTag({ name: f.name, isSample: f.sample }),
                    )
                  : facts(plural(f.ghosts, 'ghost'), 'No races yet', sampleTag({ name: f.name, isSample: f.sample }))
              }
              onPress={() => router.push(`/history/friend/${f.id}`)}
            />
          ))}
        </ListSection>
      ) : null}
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
