import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { formatMargin, gapScale, gapTrail, raceResult, type RaceResult } from '@/core';
import type { RunRecord } from '@/data';
import { GapPlot } from '@/features/charts/GapPlot';
import { Text, radius, useTheme } from '@/ui';

import { raceSeries } from './race';

/** The sparkline's size (pt). */
const LINE = { width: 60, height: 24 };
/** The letter's circle (pt) at the default text size; it grows with the text up to MAX_SCALE. */
const PILL = 20;
const MAX_SCALE = 1.35;
/** Between the two (pt). */
const GAP = 6;
/** The sparkline shows while the window is this many points wide at the default text size; below, the row's text needs the room. */
const ROOM_FOR_LINE = 345;

const LETTER = { won: 'W', lost: 'L', tie: '–' } as const;

/** "Beat your ghost by 0:14", "Ghost won by 0:05", "Dead heat"; against a friend "Beat Sam by 0:12", "Sam won by 0:06". */
export function resultText(r: RaceResult, friend?: string | null): string {
  if (r.outcome === 'tie') return 'Dead heat';
  const won = friend ? `Beat ${friend}` : 'Beat your ghost';
  const lost = friend ? `${friend} won` : 'Ghost won';
  return `${r.outcome === 'won' ? won : lost} by ${formatMargin(r.marginSec)}`;
}

/** The mark's size at the current window and text size. Rows without a result keep `width` free, so their times line up. */
export function useRaceMarkSize(): { width: number; pill: number; line: boolean } {
  const { width, fontScale } = useWindowDimensions();
  const pill = Math.round(PILL * Math.min(MAX_SCALE, Math.max(1, fontScale)));
  const line = width / fontScale >= ROOM_FOR_LINE;
  return { width: line ? LINE.width + GAP + pill : pill, pill, line };
}

/** How a run ended against the ghost (or `friend`'s): the gap along the route, and W, L or –. Renders nothing without a result. */
export function RaceMark({ run, friend }: { run: RunRecord; friend?: string | null }) {
  const { colors } = useTheme();
  const size = useRaceMarkSize();
  const result = raceResult(run);
  if (!result) return null;
  const series = raceSeries(run);
  const tie = result.outcome === 'tie';
  const background = tie ? colors.fillStrong : result.outcome === 'won' ? colors.aheadText : colors.behindText;
  return (
    <View style={[styles.mark, { width: size.width }]} accessible accessibilityRole="image" accessibilityLabel={resultText(result, friend)}>
      {size.line && series.length > 0 ? (
        <View testID="race-sparkline" style={styles.line}>
          <GapPlot
            variant="mini"
            points={series}
            scale={gapScale(gapTrail(series))}
            xMax={series[series.length - 1].d}
            height={LINE.height}
            accessibilityLabel={`Gap to ${friend ?? 'your ghost'} along the route`}
          />
        </View>
      ) : null}
      <View style={[styles.pill, { width: size.pill, height: size.pill, backgroundColor: background }]}>
        <Text variant="caption" weight="700" color={tie ? 'label' : 'onAccent'} maxFontSizeMultiplier={MAX_SCALE}>
          {LETTER[result.outcome]}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: GAP },
  line: { width: LINE.width },
  pill: { borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
