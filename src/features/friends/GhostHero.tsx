import { StyleSheet, View } from 'react-native';

import { formatFinish, possessive } from '@/core';
import { Badge, GhostMark, Text, fonts, numeric, space } from '@/ui';

/**
 * The top of the import screen and the ghost page: Sam's time, large, with the ghost; under it what and
 * when he ran, and whose it is ("FROM SAM"), labelled Simulated or Sample when it is.
 */
export function GhostHero({ time, detail, name, simulated, isSample }: { time: number | null; detail: string; name: string; simulated: boolean; isSample?: boolean }) {
  const shown = time !== null ? formatFinish(time) : '–:––';
  const labels = [...(simulated ? ['Simulated'] : []), ...(isSample ? ['Sample'] : [])];
  return (
    <View style={styles.hero} accessible accessibilityLabel={[`${possessive(name)} ghost: ${shown}`, detail, ...labels].join(', ')}>
      <View style={styles.row}>
        <Text style={[styles.time, numeric]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>
          {shown}
        </Text>
        <GhostMark size={56} />
      </View>
      <View style={styles.detail}>
        <Text variant="subheadline" color="secondaryLabel" numeric style={styles.shrink}>
          {detail}
        </Text>
        <Badge label={`From ${name}`} />
        {labels.map((l) => (
          <Badge key={l} label={l} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.l, gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.l },
  time: { flex: 1, fontFamily: fonts.rounded, fontSize: 56, lineHeight: 60, fontWeight: '700', marginLeft: -space.xxs },
  detail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.s, rowGap: space.xs },
  shrink: { flexShrink: 1 },
});
