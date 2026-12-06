import { StyleSheet, View } from 'react-native';

import { formatClock, formatDelta, formatDistance, formatPace, type SplitResult } from '@/core';
import type { RouteRecord, RunRecord } from '@/data';
import { AdvantageChart } from '@/features/charts/Charts';
import { RunMap } from '@/features/charts/RunMap';
import { useRuns } from '@/state/data-store';
import { Badge, ListRow, ListSection, Text, fonts, numeric, space, useTheme } from '@/ui';
import { formatDayTime } from '@/ui/dates';

import { recordName, recordsSetByRun } from './records';

/** What the run's baseline comparison was against. */
const OPPONENT_TITLE = { reference: 'Reference Run', best: 'Your Best Run', latest: 'Your Last Run' } as const;

function SplitRow({ s }: { s: SplitResult }) {
  const { colors } = useTheme();
  const tone = s.splitDiff >= 0 ? colors.ahead : colors.behind;
  return (
    <View
      style={styles.split}
      accessible
      accessibilityLabel={`${formatDistance(s.d)}: split ${formatClock(s.actualSplit)}, target ${formatClock(s.targetSplit)}, ${formatDelta(s.cumulativeDiff)} overall`}
    >
      <Text variant="subheadline" numeric style={styles.splitD}>
        {formatDistance(s.d)}
      </Text>
      <Text variant="subheadline" numeric style={styles.splitCol}>
        {formatClock(s.actualSplit)}
      </Text>
      <Text variant="subheadline" numeric color="secondaryLabel" style={styles.splitCol}>
        {formatClock(s.targetSplit)}
      </Text>
      <Text variant="subheadline" numeric weight="600" style={[styles.splitCol, { color: tone }]}>
        {formatDelta(s.cumulativeDiff)}
      </Text>
    </View>
  );
}

/** Finish, comparisons, splits and the ahead/behind chart for one completed run. */
export function RunReport({ run, route }: { run: RunRecord; route: RouteRecord | null }) {
  const { colors } = useTheme();
  const { data: allRuns } = useRuns();
  const s = run.summary;
  if (!s) return null;
  const r = s.route;
  const headline = r?.finishSec ?? s.runSec;
  const ghostSeries = r && r.ghostSeries.length > 1 ? r.ghostSeries : null;
  const previousBest = r?.completed && r.finishSec !== null && r.previousBestSec != null ? r.previousBestSec : null;
  const newRouteBest = previousBest !== null && r!.finishSec! < previousBest;
  const records = allRuns ? recordsSetByRun(run, allRuns) : null;
  const efforts = s.bestEfforts ?? [];
  const kms = !r || r.splits.length === 0 ? (s.kmSplits ?? []) : [];
  const fastestKm = kms.length > 1 ? kms.indexOf(Math.min(...kms)) : -1;
  return (
    <>
      <View style={styles.hero} accessible accessibilityLabel={`${r ? (r.completed ? 'Finish time' : 'Run time, route not completed') : 'Time'} ${formatClock(headline)}`}>
        <Text variant="footnote" color="secondaryLabel" weight="600" style={styles.caps}>
          {r ? (r.completed ? 'FINISH TIME' : 'ROUTE NOT COMPLETED') : 'TIME'}
        </Text>
        <Text style={[styles.time, numeric, { color: colors.label }]}>{formatClock(headline)}</Text>
        <View style={styles.badges}>
          <Text variant="footnote" color="secondaryLabel">
            {formatDayTime(run.startedAt)}
          </Text>
          {newRouteBest ? <Badge label="New Route Best" tone="accent" /> : null}
          {run.source === 'simulated' ? <Badge label="Simulated" tone="warning" /> : null}
          {run.isSample ? <Badge label="Sample" /> : null}
        </View>
      </View>

      {r && (r.baselineFinalAdvantage !== null || r.ghostFinalAdvantage !== null) ? (
        <ListSection header="Compared With">
          {r.baselineFinalAdvantage !== null ? (
            <ListRow title={OPPONENT_TITLE[run.config.opponent ?? 'reference']} value={formatDelta(r.baselineFinalAdvantage)} numericValue />
          ) : null}
          {r.ghostFinalAdvantage !== null ? <ListRow title="Ghost Target" value={formatDelta(r.ghostFinalAdvantage)} numericValue /> : null}
          {previousBest !== null ? (
            <ListRow
              icon={newRouteBest ? 'star.fill' : undefined}
              iconColor={colors.accent}
              title="Your Previous Best"
              subtitle={formatClock(previousBest)}
              value={formatDelta(previousBest - r.finishSec!)}
              numericValue
            />
          ) : null}
        </ListSection>
      ) : null}

      <ListSection header="Run">
        <ListRow title="Distance" value={formatDistance(s.distance)} numericValue />
        <ListRow title="Average Pace" value={`${formatPace(s.avgPaceSecPerKm)} /km`} numericValue />
        <ListRow title="Moving Time" value={formatClock(s.movingSec)} numericValue />
        {s.wallSec - s.runSec - (s.autoPausedSec ?? 0) > 1 ? (
          <ListRow title="Paused" value={formatClock(s.wallSec - s.runSec - (s.autoPausedSec ?? 0))} numericValue />
        ) : null}
        {(s.autoPausedSec ?? 0) > 1 ? (
          <ListRow title="Auto-Paused" subtitle="Stops left out of your time" value={formatClock(s.autoPausedSec ?? 0)} numericValue />
        ) : null}
        {s.elevation ? <ListRow title="Elevation Gain" value={`${Math.round(s.elevation.gain)} m`} numericValue /> : null}
        <ListRow
          title="GPS"
          value={s.gps.meanAccuracy !== null ? `±${Math.round(s.gps.meanAccuracy)} m avg` : '—'}
          subtitle={s.gps.gaps > 0 ? `${s.gps.gaps} signal gap${s.gps.gaps === 1 ? '' : 's'}, longest ${Math.round(s.gps.longestGapSec)} s` : undefined}
          numericValue
        />
        {r && r.offRouteSec > 0 ? <ListRow title="Off Route" value={formatClock(r.offRouteSec)} numericValue /> : null}
      </ListSection>

      {efforts.length > 0 ? (
        <ListSection header="Best Efforts" footer="Your fastest time over each distance within this run. A star marks a personal record at the time.">
          {efforts.map((e) => {
            const pr = !!records?.distances.includes(e.distance);
            return (
              <ListRow
                key={e.distance}
                icon={pr ? 'star.fill' : 'stopwatch'}
                iconColor={pr ? colors.accent : colors.secondaryLabel}
                title={recordName(e.distance)}
                subtitle={[`${formatPace((e.sec / e.distance) * 1000)} /km`, pr ? 'Personal record' : null].filter(Boolean).join(' · ')}
                value={formatClock(e.sec)}
                numericValue
              />
            );
          })}
          {records?.longest ? <ListRow icon="star.fill" iconColor={colors.accent} title="Longest Run" subtitle="Personal record" value={formatDistance(s.distance)} numericValue /> : null}
        </ListSection>
      ) : null}

      {kms.length > 0 ? (
        <ListSection header="Kilometres">
          {kms.map((sec, i) => (
            <ListRow key={i} title={`Kilometre ${i + 1}`} subtitle={i === fastestKm ? 'Fastest' : undefined} value={formatClock(sec)} numericValue />
          ))}
        </ListSection>
      ) : null}

      {r && route ? (
        <ListSection header="Map" footer="Map tiles need an internet connection. The coloured line shows where you gained or lost time.">
          <View style={styles.chart}>
            <RunMap
              points={route.geometry.points}
              series={ghostSeries ?? r.baselineSeries}
              kind={run.mode === 'record' ? null : ghostSeries ? 'ghost' : 'baseline'}
            />
          </View>
        </ListSection>
      ) : null}

      {r && r.baselineSeries.length > 1 && route ? (
        <ListSection header={ghostSeries ? 'Ahead / Behind Ghost' : 'Ahead / Behind Reference'}>
          <View style={styles.chart}>
            <AdvantageChart series={ghostSeries ?? r.baselineSeries} length={route.geometry.length} />
          </View>
        </ListSection>
      ) : null}

      {r?.climbs && r.climbs.length > 0 && route ? (
        <ListSection header="Hills" footer="Time from the bottom to the top of each climb, against your best before this run.">
          {r.climbs.map((c) => {
            const hill = route.climbs[c.index];
            return (
              <ListRow
                key={c.index}
                icon={c.isBest ? 'star.fill' : 'mountain.2'}
                iconColor={c.isBest ? colors.accent : colors.secondaryLabel}
                title={`Hill ${c.index + 1}`}
                subtitle={[
                  hill ? `${Math.round(hill.endD - hill.startD)} m · ${Math.round(hill.gain)} m up` : null,
                  c.isBest ? 'Best on this hill' : c.bestSec !== null ? `Best ${formatClock(c.bestSec)}` : 'First time',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={formatClock(c.sec)}
                numericValue
              />
            );
          })}
        </ListSection>
      ) : null}

      {r && r.splits.length > 0 ? (
        <ListSection header="Splits" footer="Split, target split, and overall time ahead (+) or behind (−) at each checkpoint.">
          <View style={styles.split}>
            {['', 'SPLIT', 'TARGET', 'OVERALL'].map((h, i) => (
              <Text key={h || i} variant="caption2" color="secondaryLabel" weight="600" style={i === 0 ? styles.splitD : styles.splitCol}>
                {h}
              </Text>
            ))}
          </View>
          {r.splits.map((sp) => (
            <SplitRow key={sp.index} s={sp} />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: space.l, paddingBottom: space.xxl, gap: space.xxs },
  caps: { letterSpacing: 1 },
  time: { fontFamily: fonts.rounded, fontSize: 64, lineHeight: 72, fontWeight: '600' },
  badges: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  chart: { padding: space.m },
  split: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingVertical: space.s + 1 },
  splitD: { flex: 1.2 },
  splitCol: { flex: 1, textAlign: 'right' },
});
