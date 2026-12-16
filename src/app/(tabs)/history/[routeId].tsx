import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { climbTimes, formatClock, formatDelta, formatDistance, formatFinish, raceResult, routeStats } from '@/core';
import { FinishTimeChart } from '@/features/charts/Charts';
import { RaceMark, resultText, useRaceMarkSize } from '@/features/runs/RaceMark';
import { effortShort } from '@/features/runs/effort';
import { facts, sampleTag } from '@/features/runs/facts';
import { ghostRecordFor, recordText } from '@/features/runs/race';
import type { RouteRecord, RunRecord } from '@/data';
import { useRoute, useRuns } from '@/state/data-store';
import { Button, GhostMark, ListRow, ListSection, Screen, Tile, TileGrid, space } from '@/ui';
import { formatDay, formatTime } from '@/ui/dates';

const TREND = { improving: 'Improving', declining: 'Slowing', steady: 'Steady' } as const;

/**
 * What a run's row says under its date. Only one line of about two facts fits beside the time and the
 * mark, so the effort shows where there's room; the run's own page has it all.
 */
function runFacts(run: RunRecord, route: RouteRecord, time: string | null): string {
  const labels = [
    time,
    run.id === route.baselineRunId ? 'Baseline' : null,
    run.id === route.referenceRunId ? 'Reference' : null,
    run.isSample ? sampleTag({ name: route.name, isSample: true }) : run.source === 'simulated' ? 'Simulated' : null,
  ].filter(Boolean);
  return facts(...labels, labels.length < 2 ? effortShort(run.effort) : null);
}

export default function RouteHistory() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const { data: route } = useRoute(routeId);
  const { data: runs } = useRuns(routeId);
  const mark = useRaceMarkSize();
  if (!route || !runs) return <Screen>{null}</Screen>;

  const stats = routeStats(
    runs.map((r) => ({ id: r.id, startedAt: r.startedAt, finishSec: r.finishSec, distance: r.distance ?? 0 })),
    route.baselineRunId,
  );
  // between the times as shown, as Compare does
  const change = stats.latest && stats.baselineSec !== null ? Math.floor(stats.latest.finishSec) - Math.floor(stats.baselineSec) : null;
  const ghost = ghostRecordFor(route.isSample, runs);
  const results = runs.map(raceResult);
  const raced = results.some((r) => r !== null);
  const uncounted = runs.some((r, i) => results[i] !== null && r.source === 'simulated' && !r.isSample);
  const dayOf = (run: { runId: string } | null) => {
    const at = stats.series.find((s) => s.runId === run?.runId)?.startedAt;
    return at === undefined ? undefined : formatDay(at);
  };
  // the time of day tells apart runs on one day
  const days = runs.map((r) => formatDay(r.startedAt));

  // per hill: best time (and when), and the latest time, over every run that reached its top
  const hills = route.climbs.map((c, i) => {
    let best: { sec: number; at: number } | null = null;
    let latest: number | null = null;
    for (const run of [...runs].sort((a, b) => a.startedAt - b.startedAt)) {
      const t = run.summary?.route ? climbTimes(run.summary.route.profile, [c])[0] : null;
      if (t === null || !(t > 0)) continue;
      latest = t;
      if (!best || t < best.sec) best = { sec: t, at: run.startedAt };
    }
    return { i, c, best, latest };
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: route.name, headerLargeTitleEnabled: false }} />
      <TileGrid>
        {ghost ? <Tile label="Ghost Record" value={recordText(ghost)} detail="wins–losses vs the ghost" hero={<GhostMark size={56} />} /> : null}
        <Tile label="Best" value={stats.best ? formatFinish(stats.best.finishSec) : '—'} detail={dayOf(stats.best)} />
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
            <FinishTimeChart series={stats.series} baselineSec={stats.baselineSec} bestRunId={stats.best?.runId ?? null} />
          </View>
        </ListSection>
      ) : null}

      <ListSection header="Runs" footer={uncounted ? "Simulated runs don't count toward your ghost record." : undefined}>
        {runs.map((r, i) => (
          <ListRow
            key={r.id}
            title={days[i]}
            subtitle={runFacts(r, route, days.indexOf(days[i]) !== days.lastIndexOf(days[i]) ? formatTime(r.startedAt) : null)}
            value={r.finishSec !== null ? formatFinish(r.finishSec) : 'DNF'}
            numericValue
            accessory={
              raced ? (
                <View testID="race-mark-room" style={{ width: mark.width }}>
                  <RaceMark run={r} />
                </View>
              ) : undefined
            }
            accessoryLabel={results[i] ? resultText(results[i]) : undefined}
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
