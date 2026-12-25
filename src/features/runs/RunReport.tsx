import { StyleSheet, View } from 'react-native';

import { DEAD_HEAT_SEC, formatClock, formatDelta, formatDistance, formatFinish, formatPace, gapScale, gapTrail, raceResult, type GapPoint, type RaceResult, type SplitResult } from '@/core';
import type { PersistedRunConfig, RouteRecord, RunRecord } from '@/data';
import { GapPlot, gapSummary } from '@/features/charts/GapPlot';
import { RunMap } from '@/features/charts/RunMap';
import { useRunRecord, useRuns } from '@/state/data-store';
import { Badge, GhostMark, ListRow, ListSection, Text, fonts, numeric, space, useTheme } from '@/ui';
import { formatDayTime } from '@/ui/dates';

import { facts } from './facts';
import { raceSeries, verdict } from './race';
import { recordName, recordsSetByRun } from './records';

/** The earlier run that was raced, as a row title and within a sentence. */
const RACED_TITLE = { reference: 'Reference Run', best: 'Your Best Run', latest: 'Your Last Run', friend: 'Friend’s Ghost' } as const;
const RACED_NAME = { reference: 'reference run', best: 'best run', latest: 'last run', friend: 'friend’s ghost' } as const;

const GRAPH_HEIGHT = 180;
/** Largest text in the splits table: four columns have to fit. */
const TABLE_TEXT = 1.4;

/** Which ghost it was: "target 24:30", or without a target "25:02 reference run", without its time if that run was deleted. */
function ghostName(config: PersistedRunConfig, racedSec: number | null): string {
  if (config.targetFinishSec !== null) return `target ${formatFinish(config.targetFinishSec)}`;
  const name = RACED_NAME[config.opponent ?? 'reference'];
  return racedSec === null ? name : `${formatFinish(racedSec)} ${name}`;
}

/** A gap's text colour; grey when it shows as 00:00. */
const gapColor = (gap: number) => (Math.abs(gap) < DEAD_HEAT_SEC ? 'secondaryLabel' : gap > 0 ? 'aheadText' : 'behindText');

interface Comparison { title: string; time: string | undefined; gap: number }

/**
 * The run's other final gaps (s). The verdict has given the one to the ghost, so that's listed only
 * without a verdict; and when the run raced was also the previous best, it's listed once. A gap between
 * two finish times is taken from the times as shown, to the second, so that they add up.
 */
function comparisons(run: RunRecord, racedSec: number | null, hasVerdict: boolean): Comparison[] {
  const r = run.summary?.route;
  if (!r) return [];
  const toRaced = r.baselineFinalAdvantage;
  const hasTarget = r.ghostFinalAdvantage !== null;
  const toGhost = r.ghostFinalAdvantage ?? toRaced;
  const finish = r.completed ? r.finishSec : null;
  const shownGap = (earlier: number) => Math.round(earlier) - Math.round(finish!);
  const best = finish !== null ? (r.previousBestSec ?? null) : null;
  const toBest = best !== null ? best - finish! : null;
  const racedBest = toBest !== null && toRaced !== null && Math.abs(toBest - toRaced) < DEAD_HEAT_SEC;
  const rows: Comparison[] = [];
  if (!hasVerdict && toGhost !== null) {
    const name = ghostName(run.config, racedSec);
    rows.push({ title: 'Your Ghost', time: name[0].toUpperCase() + name.slice(1), gap: toGhost });
  }
  if (hasTarget && toRaced !== null && !racedBest) {
    rows.push({ title: RACED_TITLE[run.config.opponent ?? 'reference'], time: racedSec !== null ? formatFinish(racedSec) : undefined, gap: finish === null ? toRaced : shownGap(racedSec ?? finish + toRaced) });
  }
  if (best !== null && (hasTarget || !racedBest)) rows.push({ title: 'Your Previous Best', time: formatFinish(best), gap: shownGap(best) });
  return rows;
}

/** Who won, by how much, and against which ghost. */
function Verdict({ result, ghost }: { result: RaceResult; ghost: string | null }) {
  const text = verdict(result);
  const color = { won: 'aheadText', lost: 'behindText', tie: 'label' }[result.outcome];
  return (
    <View style={styles.verdict} accessible accessibilityRole="header" accessibilityLabel={[text, ghost].filter(Boolean).join(', ')}>
      <Text variant="largeTitle" align="center" color={color} numeric maxFontSizeMultiplier={1.4} style={styles.verdictText}>
        {/* keeps "by 0:14" on one line */}
        {text.replace(/ by /, ' by\u00a0')}
      </Text>
      <View style={styles.ghost}>
        <GhostMark size={24} />
        <Text variant="subheadline" color="secondaryLabel" numeric maxFontSizeMultiplier={1.4} style={styles.ghostName}>
          {ghost ?? ' '}
        </Text>
      </View>
    </View>
  );
}

/** The whole race: the gap to the ghost from the start to the finish, or to where the run ended. Holds its place while the route loads. */
function RaceGraph({ series, route }: { series: GapPoint[]; route: RouteRecord | undefined }) {
  if (!route) return <View style={[styles.graph, { height: GRAPH_HEIGHT }]} />;
  const extremes = gapTrail(series);
  const current = series[series.length - 1].advantage;
  return (
    <View style={styles.graph}>
      <GapPlot
        variant="report"
        height={GRAPH_HEIGHT}
        points={series}
        scale={gapScale(extremes, current)}
        xMax={route.geometry.length}
        climbs={route.climbs}
        drawIn
        accessibilityLabel={gapSummary({ ...extremes, current })}
      />
    </View>
  );
}

/** One checkpoint. `raced` adds the ghost's split and the overall gap. */
function SplitRow({ s, raced }: { s: SplitResult; raced: boolean }) {
  const spoken = [`split ${formatClock(s.actualSplit)}`, ...(raced ? [`ghost ${formatClock(s.targetSplit)}`, `${formatDelta(s.cumulativeDiff)} overall`] : [])];
  return (
    <View style={styles.split} accessible accessibilityLabel={`${formatDistance(s.d)}: ${spoken.join(', ')}`}>
      <Text variant="subheadline" numeric maxFontSizeMultiplier={TABLE_TEXT} style={styles.splitD}>
        {formatDistance(s.d)}
      </Text>
      <Text variant="subheadline" numeric maxFontSizeMultiplier={TABLE_TEXT} style={styles.splitCol}>
        {formatClock(s.actualSplit)}
      </Text>
      {raced ? (
        <>
          <Text variant="subheadline" numeric color="secondaryLabel" maxFontSizeMultiplier={TABLE_TEXT} style={styles.splitCol}>
            {formatClock(s.targetSplit)}
          </Text>
          <Text variant="subheadline" color={gapColor(s.cumulativeDiff)} numeric weight="600" maxFontSizeMultiplier={TABLE_TEXT} style={[styles.splitCol, styles.splitGap]}>
            {formatDelta(s.cumulativeDiff)}
          </Text>
        </>
      ) : null}
    </View>
  );
}

/**
 * One completed run: the race result first, then comparisons, the run itself and its splits. `route` is
 * undefined while it loads and null when it no longer exists (a backup can restore a run without its route).
 */
export function RunReport({ run, route }: { run: RunRecord; route: RouteRecord | null | undefined }) {
  const { colors } = useTheme();
  const { data: allRuns } = useRuns();
  const opponent = useRunRecord(run.config.referenceRunId ?? undefined);
  const s = run.summary;
  if (!s) return null;
  const r = s.route;
  const headline = r?.finishSec ?? s.runSec;
  const result = raceResult(run);
  // a recording is only ever measured against itself
  const raced = run.mode === 'route';
  const series = raced ? raceSeries(run) : [];
  const racedSec = opponent.data?.finishSec ?? null;
  const name = ghostName(run.config, racedSec);
  // blank while its time loads, so the line doesn't change under the reader
  const ghost = run.config.targetFinishSec !== null ? name : opponent.loading && opponent.data === undefined ? null : `your ${name}`;
  const previousBest = r?.completed && r.finishSec !== null && r.previousBestSec != null ? r.previousBestSec : null;
  // simulated runs never set records
  const newRouteBest = (run.source === 'gps' || run.isSample) && previousBest !== null && r!.finishSec! < previousBest;
  const compared = raced ? comparisons(run, racedSec, !!result) : [];
  const timeLabel = !r ? ['Time', 'TIME'] : r.completed ? ['Finish time', 'FINISH TIME'] : ['Route not completed, run time', 'ROUTE NOT COMPLETED'];
  const badges: { label: string; tone?: 'accent' | 'warning' }[] = [
    ...(newRouteBest ? [{ label: 'New Route Best', tone: 'accent' as const }] : []),
    ...(run.source === 'simulated' ? [{ label: 'Simulated' }] : []),
    ...(run.isSample ? [{ label: 'Sample' }] : []),
  ];
  const records = allRuns ? recordsSetByRun(run, allRuns) : null;
  const efforts = s.bestEfforts ?? [];
  const kms = !r || r.splits.length === 0 ? (s.kmSplits ?? []) : [];
  const fastestKm = kms.length > 1 ? kms.indexOf(Math.min(...kms)) : -1;
  return (
    <>
      <View style={styles.hero}>
        {result ? <Verdict result={result} ghost={ghost} /> : null}
        <View style={styles.finish} accessible accessibilityLabel={[`${timeLabel[0]} ${formatFinish(headline)}`, formatDayTime(run.startedAt), ...badges.map((b) => b.label)].join(', ')}>
          <Text variant="footnote" color="secondaryLabel" weight="600" style={styles.caps}>
            {timeLabel[1]}
          </Text>
          <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4} style={[styles.time, result && styles.timeBelowVerdict, numeric]}>
            {formatFinish(headline)}
          </Text>
          <View style={styles.when}>
            <Text variant="footnote" color="secondaryLabel">
              {formatDayTime(run.startedAt)}
            </Text>
            {badges.length > 0 ? (
              <View style={styles.badges}>
                {badges.map((b) => (
                  <Badge key={b.label} {...b} />
                ))}
              </View>
            ) : null}
          </View>
        </View>
        {series.length > 0 && route !== null ? <RaceGraph series={series} route={route} /> : null}
      </View>

      {compared.length > 0 ? (
        <ListSection header="Compared With" footer={`Ahead (+) or behind (−) ${result ? 'at the finish' : 'where this run ended'}.`}>
          {compared.map((c) => (
            <ListRow
              key={c.title}
              title={c.title}
              subtitle={c.time}
              accessory={
                <Text color={gapColor(c.gap)} numeric weight="600" numberOfLines={1}>
                  {formatDelta(c.gap)}
                </Text>
              }
              accessoryLabel={formatDelta(c.gap)}
            />
          ))}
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
                // the 1 km effort is its own pace
                subtitle={facts(e.distance === 1000 ? null : `${formatPace((e.sec / e.distance) * 1000)} /km`, pr ? 'Personal record' : null)}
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
        <ListSection header="Map" footer={`Map tiles need an internet connection.${series.length > 0 ? ` The coloured line shows where you were ahead or behind${r.completed ? '' : ', up to where you stopped'}.` : ''}`}>
          <View style={styles.map}>
            <RunMap points={route.geometry.points} series={series} kind={series.length > 0 ? 'ghost' : null} ranTo={r.completed ? undefined : series.at(-1)?.d} />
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
                subtitle={facts(
                  hill ? `${Math.round(hill.endD - hill.startD)} m` : null,
                  hill ? `${Math.round(hill.gain)} m up` : null,
                  c.isBest ? 'Best on this hill' : c.bestSec !== null ? `Best ${formatClock(c.bestSec)}` : 'First time',
                )}
                value={formatClock(c.sec)}
                numericValue
              />
            );
          })}
        </ListSection>
      ) : null}

      {r && r.splits.length > 0 ? (
        <ListSection
          header="Splits"
          footer={
            raced
              ? 'Your split, your ghost’s split, and your overall time ahead (+) or behind (−) at each checkpoint.'
              : 'Your time from each checkpoint to the next.'
          }
        >
          <View style={styles.split}>
            {['', 'SPLIT', ...(raced ? ['GHOST', 'OVERALL'] : [])].map((h, i) => (
              <Text
                key={h || i}
                variant="caption2"
                color="secondaryLabel"
                weight="600"
                maxFontSizeMultiplier={TABLE_TEXT}
                style={i === 0 ? styles.splitD : [styles.splitCol, i === 3 && styles.splitGap]}
              >
                {h}
              </Text>
            ))}
          </View>
          {r.splits.map((sp) => (
            <SplitRow key={sp.index} s={sp} raced={raced} />
          ))}
        </ListSection>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: space.l, paddingHorizontal: space.l, paddingBottom: space.xxl, gap: space.xl },
  verdict: { alignItems: 'center', gap: space.xs },
  verdictText: { fontFamily: fonts.rounded },
  ghost: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  ghostName: { flexShrink: 1 },
  finish: { alignItems: 'center', alignSelf: 'stretch', gap: space.xxs },
  caps: { letterSpacing: 1 },
  time: { fontFamily: fonts.rounded, fontSize: 64, lineHeight: 72, fontWeight: '600' },
  timeBelowVerdict: { fontSize: 34, lineHeight: 41 },
  when: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: space.s, rowGap: space.xs },
  badges: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: space.s, rowGap: space.xs },
  graph: { alignSelf: 'stretch' },
  map: { padding: space.m },
  split: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingVertical: space.s + 1 },
  splitD: { flex: 1.25 },
  splitCol: { flex: 0.8, textAlign: 'right' },
  splitGap: { flex: 1.15 },
});
