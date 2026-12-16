import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { fonts, numeric, radius, space } from '../theme';
import { useTheme } from '../use-theme';
import { Text } from './Text';

export interface TileProps {
  label: string;
  value: string;
  detail?: string;
  compact?: boolean;
  /** Makes this the screen's main number: larger, across the whole row, with this picture beside it. */
  hero?: ReactNode;
}

/** A statistic card: small label, large rounded number, optional detail line. */
export function Tile({ label, value, detail, compact, hero }: TileProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.tile, compact && styles.compact, hero ? styles.hero : null, { backgroundColor: colors.surface }]}
      accessible
      accessibilityLabel={`${label} ${value}${detail ? `, ${detail}` : ''}`}
    >
      <View style={[styles.text, hero ? styles.heroText : null]}>
        <Text variant="footnote" color="secondaryLabel" weight="600" numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
        <Text
          style={[hero ? styles.valueHero : compact ? styles.valueCompact : styles.value, numeric, { color: colors.label }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          {...(hero ? { maxFontSizeMultiplier: 1.35 } : null)}
        >
          {value}
        </Text>
        {detail ? (
          <Text variant="caption" color="secondaryLabel" numberOfLines={hero ? 2 : 1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {hero}
    </View>
  );
}

/** Wrapping grid of tiles (two per row; `compact` tiles three per row). */
export function TileGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m, marginHorizontal: space.l, marginBottom: space.xxl },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: radius.m, padding: space.l, borderCurve: 'continuous' },
  // narrower sides, so "15.4 km" fits a third of an iPhone SE
  compact: { flexBasis: '30%', paddingVertical: space.m, paddingHorizontal: space.s + 2 },
  hero: { flexBasis: '100%', flexDirection: 'row', alignItems: 'center', gap: space.l, paddingRight: space.xl },
  text: { gap: space.xxs },
  heroText: { flex: 1 },
  value: { fontFamily: fonts.rounded, fontSize: 28, lineHeight: 34, fontWeight: '600' },
  valueHero: { fontFamily: fonts.rounded, fontSize: 48, lineHeight: 54, fontWeight: '700' },
  valueCompact: { fontFamily: fonts.rounded, fontSize: 22, lineHeight: 28, fontWeight: '600' },
});
