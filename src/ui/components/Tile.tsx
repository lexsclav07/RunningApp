import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { fonts, numeric, radius, space } from '../theme';
import { useTheme } from '../use-theme';
import { Text } from './Text';

/** A statistic card: small label, large rounded number, optional detail line. */
export function Tile({ label, value, detail, compact }: { label: string; value: string; detail?: string; compact?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.tile, compact && styles.compact, { backgroundColor: colors.surface }]}
      accessible
      accessibilityLabel={`${label} ${value}${detail ? `, ${detail}` : ''}`}
    >
      <Text variant="footnote" color="secondaryLabel" weight="600">
        {label}
      </Text>
      <Text style={[compact ? styles.valueCompact : styles.value, numeric, { color: colors.label }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {detail ? (
        <Text variant="caption" color="secondaryLabel" numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

/** Wrapping grid of tiles (two per row; `compact` tiles three per row). */
export function TileGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m, marginHorizontal: space.l, marginBottom: space.xxl },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: radius.m, padding: space.l, gap: space.xxs, borderCurve: 'continuous' },
  compact: { flexBasis: '30%', padding: space.m },
  value: { fontFamily: fonts.rounded, fontSize: 28, lineHeight: 34, fontWeight: '600' },
  valueCompact: { fontFamily: fonts.rounded, fontSize: 22, lineHeight: 28, fontWeight: '600' },
});
