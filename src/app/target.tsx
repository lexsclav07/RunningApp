import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { finishTime, formatClock, formatDistance, formatFinish, formatPace, ghostProfile, targetFinishOrNull, timeAt, type TargetSpec } from '@/core';
import { setTarget } from '@/data';
import { RACED_RUN } from '@/features/run/labels';
import { racePlan } from '@/features/run/race-plan';
import { useMutation, useRoute, useRunRecord } from '@/state/data-store';
import { OPPONENT_LABEL, type Opponent } from '@/state/opponent';
import { Button, Icon, ListRow, ListSection, Screen, SegmentedControl, Text, fonts, numeric, space, useTheme } from '@/ui';

type Kind = 'none' | TargetSpec['kind'];
/** Negative split choices (%); 0 = even pacing. */
type Split = 0 | 2 | 4 | 6;

function Stepper({ value, onMinus, onPlus, label }: { value: string; onMinus: () => void; onPlus: () => void; label: string }) {
  const { colors } = useTheme();
  const btn = (icon: 'minus' | 'plus', onPress: () => void, a11y: string) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => [styles.step, { backgroundColor: colors.fill, opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name={icon} size={20} weight="semibold" color={colors.accent} fallback={icon === 'minus' ? '−' : '+'} />
    </Pressable>
  );
  return (
    <View style={styles.stepper} accessible={false}>
      {btn('minus', onMinus, `Decrease ${label}`)}
      <Text accessibilityLabel={`${label} ${value}`} style={[styles.big, numeric, { color: colors.label }]}>
        {value}
      </Text>
      {btn('plus', onPlus, `Increase ${label}`)}
    </View>
  );
}

function nearestSplit(pct: number): Split {
  const options: Split[] = [0, 2, 4, 6];
  return options.reduce((best, o) => (Math.abs(o - pct) < Math.abs(best - pct) ? o : best), 0 as Split);
}

/**
 * The route's target, shown against the run it is measured from: the run you race from the Run tab
 * (`runId`, `opponent`), otherwise the route's reference.
 */
export default function TargetSheet() {
  const { routeId, runId, opponent: raced } = useLocalSearchParams<{ routeId: string; runId?: string; opponent?: Opponent }>();
  const { data: route } = useRoute(routeId);
  const { data: reference } = useRunRecord(runId ?? route?.referenceRunId);
  const opponent: Opponent = raced === 'best' || raced === 'latest' ? raced : 'reference';
  const runName = OPPONENT_LABEL[opponent];
  const mutate = useMutation();
  const { colors } = useTheme();
  const refFinish = reference?.finishSec ?? null;

  const initial = route?.target ?? null;
  const [kind, setKind] = useState<Kind | null>(null);
  const [finish, setFinish] = useState<number | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [split, setSplit] = useState<Split | null>(null);

  if (!route || refFinish === null) return <Screen>{null}</Screen>;

  const k: Kind = kind ?? initial?.kind ?? 'improvementSeconds';
  const fin = finish ?? (initial?.kind === 'finishTime' ? initial.seconds : Math.round(refFinish - 30));
  const sec = seconds ?? (initial?.kind === 'improvementSeconds' ? initial.seconds : 30);
  const pct = percent ?? (initial?.kind === 'improvementPercent' ? initial.percent : 2);
  const neg: Split = split ?? nearestSplit(initial?.negativeSplitPercent ?? 0);

  const base: TargetSpec | null =
    k === 'none' ? null : k === 'finishTime' ? { kind: k, seconds: fin } : k === 'improvementSeconds' ? { kind: k, seconds: sec } : { kind: k, percent: pct };
  const spec: TargetSpec | null = base && neg > 0 ? { ...base, negativeSplitPercent: neg } : base;
  // null for a saved target that gives no time against this run (a damaged backup): the steppers fix it
  const target = spec ? targetFinishOrNull(refFinish, spec) : null;
  const diff = target !== null ? refFinish - target : 0;
  // the ghost's halves, from the raced run's own pacing
  const refProfile = reference?.summary?.route?.profile ?? null;
  const ghost = target !== null && refProfile && finishTime(refProfile) > 0 ? ghostProfile(refProfile, target, neg) : null;
  const firstHalf = ghost ? timeAt(ghost, route.geometry.length / 2) : null;
  const plan = ghost ? racePlan(route.geometry.length, ghost, route.climbs) : [];

  // without a target the comparison is ignored, so it stays as chosen; a new target on a route left at
  // Reference (as None used to leave it) is raced
  const mode = spec && !route.target && route.comparisonMode === 'baseline' ? 'both' : route.comparisonMode;
  const save = async () => {
    await mutate((db) => setTarget(db, route.id, spec, mode));
    router.back();
  };

  return (
    <Screen>
      <ListSection>
        <ListRow title={`${runName} Finish`} value={formatFinish(refFinish)} numericValue />
      </ListSection>
      <View style={styles.segment}>
        <SegmentedControl<Kind>
          accessibilityLabel="Target type"
          value={k}
          onChange={setKind}
          options={[
            { value: 'none', label: 'None' },
            { value: 'improvementSeconds', label: 'Seconds' },
            { value: 'improvementPercent', label: 'Percent' },
            { value: 'finishTime', label: 'Time' },
          ]}
        />
      </View>
      {k === 'finishTime' ? (
        <Stepper label="Target finish time" value={formatFinish(fin)} onMinus={() => setFinish(Math.max(60, fin - 5))} onPlus={() => setFinish(fin + 5)} />
      ) : k === 'improvementSeconds' ? (
        <Stepper label="Seconds faster" value={`−${sec} s`} onMinus={() => setSeconds(Math.max(5, sec - 5))} onPlus={() => setSeconds(Math.min(Math.floor(refFinish / 2), sec + 5))} />
      ) : k === 'improvementPercent' ? (
        <Stepper label="Percent faster" value={`−${pct.toFixed(1)}%`} onMinus={() => setPercent(Math.max(0.5, pct - 0.5))} onPlus={() => setPercent(Math.min(20, pct + 0.5))} />
      ) : null}

      {target !== null ? (
        <>
          <ListSection
            header="Pacing"
            footer={
              neg > 0
                ? `Negative split: the ghost starts a little slower and finishes faster, its second half about ${neg}% quicker than its first. It still keeps your ${RACED_RUN[opponent]}’s pacing on the hills.`
                : `Even: the ghost keeps your ${RACED_RUN[opponent]}’s pacing, slower on the hills, faster on the flat, scaled evenly to finish at the target.`
            }
          >
            <View style={styles.segmentInset}>
              <SegmentedControl<Split>
                accessibilityLabel="Ghost pacing"
                value={neg}
                onChange={setSplit}
                options={[
                  { value: 0, label: 'Even' },
                  { value: 2, label: '2% Neg.', accessibilityLabel: '2 percent negative split' },
                  { value: 4, label: '4% Neg.', accessibilityLabel: '4 percent negative split' },
                  { value: 6, label: '6% Neg.', accessibilityLabel: '6 percent negative split' },
                ]}
              />
            </View>
          </ListSection>
          <ListSection header="Ghost">
            <ListRow title="Target Finish" value={formatFinish(target)} numericValue />
            <ListRow title={`${diff >= 0 ? 'Faster' : 'Slower'} Than ${runName}`} value={`${Math.round(Math.abs(diff))} s`} numericValue />
            <ListRow title="Average Pace" value={`${formatPace((target / route.geometry.length) * 1000)} /km`} numericValue />
            {/* two rows, not one fragment: the section draws its lines between its own children */}
            {firstHalf !== null ? <ListRow title="First Half" value={formatClock(firstHalf)} numericValue /> : null}
            {/* from the seconds shown, so the halves add up to the target shown (rounded, as finish times are) */}
            {firstHalf !== null ? <ListRow title="Second Half" value={formatClock(Math.round(target) - Math.floor(firstHalf))} numericValue /> : null}
          </ListSection>
          {plan.length > 1 ? (
            <ListSection header="Race Plan" footer="Where the ghost will be along the route, and its pace for each stretch. Climbs are marked.">
              {plan.map((p, i) => (
                <ListRow
                  key={p.d}
                  icon={i === plan.length - 1 ? 'flag.checkered' : p.climb ? 'mountain.2' : 'figure.run'}
                  iconColor={p.climb ? colors.behind : colors.secondaryLabel}
                  title={formatDistance(p.d)}
                  subtitle={`${formatPace(p.pace)} /km${p.climb ? ' · climb' : ''}${i === plan.length - 1 ? ' · finish' : ''}`}
                  value={i === plan.length - 1 ? formatFinish(p.elapsed) : formatClock(p.elapsed)}
                  numericValue
                />
              ))}
            </ListSection>
          ) : null}
        </>
      ) : (
        <Text variant="footnote" color="secondaryLabel" style={styles.note}>
          Without a target you’ll be compared with your {RACED_RUN[opponent]} only.
        </Text>
      )}
      <View style={styles.save}>
        <Button size="large" title="Save" onPress={() => void save()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  segment: { marginHorizontal: space.l, marginBottom: space.xxl },
  segmentInset: { padding: space.s },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xxl, marginBottom: space.xxl },
  step: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  big: { fontFamily: fonts.rounded, fontSize: 44, fontWeight: '600', minWidth: 150, textAlign: 'center' },
  note: { marginHorizontal: space.xxxl, marginBottom: space.xxl },
  save: { marginHorizontal: space.l },
});
