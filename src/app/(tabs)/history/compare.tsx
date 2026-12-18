import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { buildCheckpoints, checkpointInterval, compareProfiles, formatDelta, formatDistance, formatFinish } from '@/core';
import { runFacts, timesToTellApart } from '@/features/runs/facts';
import { useRoute, useRuns } from '@/state/data-store';
import { Icon, ListRow, ListSection, Screen, Text, space, useTheme } from '@/ui';
import { formatDay, formatDayTime } from '@/ui/dates';

/** Ahead, behind, or neither when it shows as 00:00. `diff` is B's time less A's (whole s). */
const diffColor = (diff: number) => (diff === 0 ? 'secondaryLabel' : diff < 0 ? 'aheadText' : 'behindText');

/** The table's text: four columns have to fit, so it grows less than other text and shrinks rather than wrap. */
const CELL = { variant: 'subheadline', numeric: true, numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: 1.35 } as const;

/** Two completed runs side by side at each checkpoint of the route. */
export default function CompareRuns() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const { data: route } = useRoute(routeId);
  const { data: runs } = useRuns(routeId);
  const { colors } = useTheme();
  const [picked, setPicked] = useState<string[] | null>(null);
  if (!route || !runs) return <Screen>{null}</Screen>;

  const done = runs.filter((r) => r.summary?.route?.completed);
  // the baseline against the newest run you ran yourself (a sample route's runs are all simulated), else the newest
  const others = done.filter((r) => r.id !== route.baselineRunId);
  const other = others.find((r) => r.isSample || r.source !== 'simulated') ?? others[0];
  const defaults = [route.baselineRunId, other?.id].filter((x): x is string => !!x);
  const times = timesToTellApart(done);
  const sel = picked ?? defaults;
  const [a, b] = sel.map((id) => done.find((r) => r.id === id));
  // A and B on one day are told apart by the time
  const when = (t: number) => (a && b && formatDay(a.startedAt) === formatDay(b.startedAt) ? formatDayTime(t) : formatDay(t));

  const toggle = (id: string) => {
    const cur = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id].slice(-2);
    setPicked(cur);
  };

  const rows =
    a?.summary?.route && b?.summary?.route
      ? compareProfiles(
          a.summary.route.profile,
          b.summary.route.profile,
          buildCheckpoints(
            route.geometry.length,
            a.summary.route.profile,
            a.summary.route.profile,
            checkpointInterval(route.geometry.length),
          ).map((c) => c.d),
          // the difference between the times as shown, so each row adds up
        ).map((r) => ({ ...r, diff: Math.round(r.b) - Math.round(r.a) }))
      : [];

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Compare', headerLargeTitleEnabled: false }} />
      <ListSection header="Choose Two Runs">
        {done.map((r, i) => (
          <ListRow
            key={r.id}
            title={formatDay(r.startedAt)}
            subtitle={runFacts(r, route, times[i])}
            value={r.finishSec !== null ? formatFinish(r.finishSec) : undefined}
            numericValue
            chevron={false}
            onPress={() => toggle(r.id)}
            accessoryLabel={!sel.includes(r.id) ? 'Not selected' : sel[0] === r.id ? 'Run A' : 'Run B'}
            accessory={
              <View style={styles.pick}>
                {sel.includes(r.id) ? (
                  <Text variant="subheadline" weight="700" color="accent" maxFontSizeMultiplier={1.35}>
                    {sel[0] === r.id ? 'A' : 'B'}
                  </Text>
                ) : (
                  <Icon name="circle" size={18} color={colors.tertiaryLabel} fallback="○" />
                )}
              </View>
            }
          />
        ))}
      </ListSection>

      {rows.length > 0 && a && b ? (
        <ListSection
          header={`A ${when(a.startedAt)} · B ${when(b.startedAt)}`}
          footer="Elapsed time at each checkpoint. The last column is how far B was ahead (+) or behind (−) of A at that point."
        >
          <View style={styles.row}>
            {['', 'A', 'B', 'B vs A'].map((h, i) => (
              <Text key={h || i} variant="caption2" weight="600" maxFontSizeMultiplier={1.35} color="secondaryLabel" style={i === 0 ? styles.first : i === 3 ? styles.diff : styles.col}>
                {h}
              </Text>
            ))}
          </View>
          {rows.map((r) => (
            <View
              key={r.d}
              style={styles.row}
              accessible
              accessibilityLabel={`${formatDistance(r.d)}: A ${formatFinish(r.a)}, B ${formatFinish(r.b)}, B ${formatDelta(-r.diff)}`}
            >
              <Text {...CELL} style={styles.first}>
                {formatDistance(r.d)}
              </Text>
              <Text {...CELL} style={styles.col}>
                {formatFinish(r.a)}
              </Text>
              <Text {...CELL} style={styles.col}>
                {formatFinish(r.b)}
              </Text>
              <Text {...CELL} weight="600" color={diffColor(r.diff)} style={styles.diff}>
                {formatDelta(-r.diff)}
              </Text>
            </View>
          ))}
        </ListSection>
      ) : (
        <Text variant="footnote" color="secondaryLabel" align="center" style={styles.hint}>
          Select two runs that completed the route.
        </Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // one width for the letters and the empty circles, so the times line up
  pick: { width: 20, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingVertical: space.s + 1, gap: space.s },
  first: { flex: 1.25 },
  col: { flex: 0.95, textAlign: 'right' },
  diff: { flex: 1.2, textAlign: 'right' },
  hint: { marginHorizontal: space.xxxl },
});
