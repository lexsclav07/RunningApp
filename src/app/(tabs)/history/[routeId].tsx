import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { climbTimes, formatClock, formatDelta, formatDistance, formatFinish, raceResult, routeStats } from '@/core';
import { FinishTimeChart } from '@/features/charts/Charts';
import { RaceMark, resultText, useRaceMarkSize } from '@/features/runs/RaceMark';
import { facts, runFacts, timesToTellApart } from '@/features/runs/facts';
import { friendNameOf, ghostRecordFor, recordText } from '@/features/runs/race';
import { isFriendRace, type RunRecord } from '@/data';
import { countedRuns } from '@/state/counted-runs';
import { useFriends, useRoute, useRuns } from '@/state/data-store';
import { Button, GhostMark, ListRow, ListSection, Screen, Tile, TileGrid, space } from '@/ui';
import { formatDay } from '@/ui/dates';

const TREND = { improving: 'Improving', declining: 'Slowing', steady: 'Steady' } as const;

export default function RouteHistory() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const { data: route } = useRoute(routeId);
  const { data: runs } = useRuns(routeId);
  const { data: friends } = useFriends();
  const mark = useRaceMarkSize();
  if (!route || !runs) return <Screen>{null}</Screen>;

  const input = (list: readonly RunRecord[]) =>
    list.map((r) => ({ id: r.id, startedAt: r.startedAt, finishSec: r.finishSec, distance: r.distance ?? 0 }));
  const stats = routeStats(input(runs), route.baselineRunId);
  // bests only from the runs that count toward them (no simulated run on a real route), as on the Routes
  // list and in a run; the other figures are over every run listed here
  const counted = countedRuns(route, runs);
  const countedIds = new Set(counted.map((r) => r.id));
  const best = routeStats(input(counted), route.baselineRunId).best;
  // between the times as shown (formatFinish rounds them), as Compare does
  const change = stats.latest && stats.baselineSec !== null ? Math.round(stats.latest.finishSec) - Math.round(stats.baselineSec) : null;
  const ghost = ghostRecordFor(route.isSample, runs);
  const results = runs.map(raceResult);
  const raced = results.some((r) => r !== null);
  const uncounted = runs.some((r, i) => results[i] !== null && r.source === 'simulated' && !r.isSample && !isFriendRace(r));
  const friendRaced = runs.some((r, i) => results[i] !== null && isFriendRace(r));
  // each race against a friend names him as he's called now
  const names = new Map((friends ?? []).map((f) => [f.id, f.name]));
  const against = runs.map((r) => friendNameOf(r, names));
  const footer = [uncounted ? "Simulated runs don't count toward your ghost record." : null, friendRaced ? 'Races against friends don’t count toward your ghost record.' : null]
    .filter(Boolean)
    .join(' ');
  const dayOf = (run: { runId: string } | null) => {
    const at = stats.series.find((s) => s.runId === run?.runId)?.startedAt;
    return at === undefined ? undefined : formatDay(at);
  };
  const times = timesToTellApart(runs);

  // per hill: best time (and when) over the runs that count, and the latest time over every run, that reached its top
  const hills = route.climbs.map((c, i) => {
    let best: { sec: number; at: number } | null = null;
    let latest: number | null = null;
    for (const run of [...runs].sort((a, b) => a.startedAt - b.startedAt)) {
      const t = run.summary?.route ? climbTimes(run.summary.route.profile, [c])[0] : null;
      if (t === null || !(t > 0)) continue;
      latest = t;
      if (countedIds.has(run.id) && (!best || t < best.sec)) best = { sec: t, at: run.startedAt };
    }
    return { i, c, best, latest };
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: route.name, headerLargeTitleEnabled: false }} />
      <TileGrid>
        {ghost ? <Tile label="Ghost Record" value={recordText(ghost)} detail="wins–losses vs the ghost" hero={<GhostMark size={56} />} /> : null}
        <Tile label="Best" value={best ? formatFinish(best.finishSec) : '—'} detail={dayOf(best)} />
        <Tile label="Latest" value={stats.latest ? formatFinish(stats.latest.finishSec) : '—'} detail={dayOf(stats.latest)} />
        <Tile
          label="Average"
          value={stats.averageSec !== null ? formatFinish(stats.averageSec) : '—'}
          detail={stats.averageSec !== null ? `${stats.series.length} finish${stats.series.length === 1 ? '' : 'es'}` : undefined}
        />
        <Tile
          label="vs Baseline"
          value={change !== null ? formatDelta(-change) : '—'}
          detail={change === null ? undefined : change < 0 ? 'faster' : change > 0 ? 'slower' : 'the same'}
        />
      </TileGrid>

      {stats.series.length > 0 ? (
        <ListSection header="Finish Times" footer={stats.series.length > 1 ? 'Faster runs plot higher. The dashed line is your original baseline.' : undefined}>
          <View style={styles.chart}>
            <FinishTimeChart series={stats.series} baselineSec={stats.baselineSec} bestRunId={best?.runId ?? null} />
          </View>
        </ListSection>
      ) : null}

      <ListSection header="Runs" footer={footer || undefined}>
        {runs.map((r, i) => (
          <ListRow
            key={r.id}
            title={formatDay(r.startedAt)}
            subtitle={runFacts(r, route, times[i], against[i])}
            value={r.finishSec !== null ? formatFinish(r.finishSec) : 'DNF'}
            numericValue
            accessory={
              raced ? (
                <View testID="race-mark-room" style={{ width: mark.width }}>
                  <RaceMark run={r} friend={against[i]} />
                </View>
              ) : undefined
            }
            accessoryLabel={results[i] ? resultText(results[i], against[i]) : undefined}
            onPress={() => router.push(`/run/${r.id}`)}
          />
        ))}
      </ListSection>
      {stats.series.length >= 2 ? (
        <View style={styles.compare}>
          <Button variant="tinted" title="Compare Two Runs" icon="arrow.left.arrow.right" onPress={() => router.push({ pathname: '/history/compare', params: { routeId: route.id } })} />
        </View>
      ) : null}

      {hills.length > 0 ? (
        <ListSection header="Hill Bests" footer="Fastest time from the bottom to the top of each climb. During a run you'll hear when you beat one.">
          {hills.map(({ i, c, best, latest }) => (
            <ListRow
              key={i}
              icon="mountain.2"
              title={`Hill ${i + 1}`}
              // the hill itself, then its times
              subtitle={[
                facts(formatDistance(c.endD - c.startD), `${Math.round(c.gain)} m up`, `${Math.round(c.avgGrade * 100)}%`),
                best ? facts(`set ${formatDay(best.at)}`, latest !== null && latest !== best.sec ? `latest ${formatClock(latest)}` : null) : null,
              ]
                .filter(Boolean)
                .join('\n')}
              value={best ? formatClock(best.sec) : '—'}
              numericValue
            />
          ))}
        </ListSection>
      ) : null}

      <ListSection header="Summary">
        <ListRow title="Runs" value={String(stats.count)} numericValue />
        <ListRow title="Total Distance" value={formatDistance(stats.totalDistance)} numericValue />
        <ListRow title="Trend" value={stats.trend ? TREND[stats.trend] : 'Needs 3+ runs'} />
      </ListSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chart: { padding: space.m },
  compare: { marginHorizontal: space.l, marginBottom: space.xxl },
});
