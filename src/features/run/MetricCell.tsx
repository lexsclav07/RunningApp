import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { Text, fonts, metricLabel, numeric, useTheme } from '@/ui';

/** Font size (pt) of the smaller metrics. */
const SMALL = 24;

/**
 * Font size (pt) of a row of three top metrics: one for all of them, as large as the columns of a phone `width`
 * pt wide allow, and a step smaller once the clock shows hours.
 */
export function topMetricSize(width: number, runSec: number): number {
  const size = Math.min(36, Math.round((width - 64) / 10));
  return runSec < 3600 ? size : Math.round(size * 0.87);
}

/**
 * A labelled metric on the run screen. `size` (pt) sets its weight in the hierarchy; `flex` its share of the row;
 * `grow` how far the number follows Dynamic Type, where its column has the room.
 */
export function MetricCell({
  label,
  value,
  unit,
  size = SMALL,
  tone = 'label',
  flex = 1,
  grow,
  accessibilityLabel,
}: {
  label: string;
  value: string;
  unit?: string;
  size?: number;
  tone?: 'label' | 'accent' | 'warning' | 'secondary';
  flex?: number;
  grow?: number;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const color =
    tone === 'accent' ? colors.accent : tone === 'warning' ? colors.behindText : tone === 'secondary' ? colors.secondaryLabel : colors.label;
  // the labels follow Dynamic Type; three numbers fill their columns, except the small ones on a wide phone
  const roomy = useWindowDimensions().width >= 400 && size <= SMALL;
  const growth = grow ?? (roomy ? 1.1 : 1);
  return (
    <View style={[styles.cell, { flex }]} accessible accessibilityLabel={accessibilityLabel ?? `${label} ${value}${unit ? ` ${unit}` : ''}`}>
      <Text color="secondaryLabel" style={metricLabel} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {label}
      </Text>
      <View style={styles.valueRow}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={growth}
          style={[styles.value, numeric, { fontSize: size, lineHeight: Math.round(size * 1.15), color }]}
        >
          {value}
        </Text>
        {unit ? (
          <Text variant="footnote" color="secondaryLabel" weight="600" numeric numberOfLines={1} maxFontSizeMultiplier={growth}>
            {unit}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cell: { gap: 2 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  value: { flexShrink: 1, fontFamily: fonts.rounded, fontWeight: '600' },
});
