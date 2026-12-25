import type { SymbolViewProps } from 'expo-symbols';
import { StyleSheet, View } from 'react-native';

import { possessive, shortName, type GpsQuality, type MatchState } from '@/core';
import { OPPONENT_LABEL, type Opponent } from '@/state/opponent';
import { Icon, Text, space, useTheme } from '@/ui';

type Tone = 'ok' | 'neutral' | 'warning' | 'danger';

/** Calm while all is well: only a problem colours its words. */
function Chip({ icon, text, tone, a11y }: { icon: SymbolViewProps['name']; text: string; tone: Tone; a11y: string }) {
  const { colors } = useTheme();
  const color = tone === 'ok' ? colors.accent : tone === 'warning' ? colors.behindText : tone === 'danger' ? colors.danger : colors.secondaryLabel;
  return (
    <View style={[styles.chip, { backgroundColor: colors.fill }]} accessible accessibilityLabel={a11y}>
      <Icon name={icon} size={11} color={color} weight="semibold" />
      <Text variant="caption2" weight="700" maxFontSizeMultiplier={1.2} style={{ color: tone === 'ok' ? colors.secondaryLabel : color, letterSpacing: 0.4 }}>
        {text}
      </Text>
    </View>
  );
}

const GPS: Record<GpsQuality, { text: string; tone: Tone }> = {
  good: { text: 'GPS', tone: 'ok' },
  fair: { text: 'GPS', tone: 'neutral' },
  poor: { text: 'WEAK GPS', tone: 'warning' },
  none: { text: 'NO GPS', tone: 'danger' },
};

const MATCH: Record<MatchState, { text: string; tone: Tone; icon: SymbolViewProps['name'] }> = {
  onRoute: { text: 'ON ROUTE', tone: 'ok', icon: 'point.topleft.down.to.point.bottomright.curvepath' },
  acquiring: { text: 'HEAD TO START', tone: 'neutral', icon: 'flag' },
  offRoute: { text: 'OFF ROUTE', tone: 'warning', icon: 'exclamationmark.triangle.fill' },
  lost: { text: 'SIGNAL LOST', tone: 'danger', icon: 'location.slash' },
};

/** GPS and route state, at the top of the run screen. */
export function StatusChips({ gps, accuracy, match }: { gps: GpsQuality; accuracy: number | null; match: MatchState | null }) {
  const g = GPS[gps];
  return (
    <View style={[styles.row, styles.end]}>
      <Chip
        icon="location.fill"
        text={g.text}
        tone={g.tone}
        a11y={`GPS ${gps}${accuracy !== null ? `, accurate to ${Math.round(accuracy)} metres` : ''}`}
      />
      {match ? <Chip icon={MATCH[match].icon} text={MATCH[match].text} tone={MATCH[match].tone} a11y={MATCH[match].text.toLowerCase()} /> : null}
    </View>
  );
}

/** The tag's room for a friend's name: their first name, as on the Live Activity. */
const TAG_NAME_MAX = 12;

/**
 * What stays true for the whole run: simulated, tracked only on screen, racing another run of yours or a
 * friend's ghost ("VS SAM"). Nothing when none applies.
 */
export function RunTags({
  simulated,
  foregroundOnly,
  opponent,
  friend,
}: {
  simulated: boolean;
  foregroundOnly: boolean;
  opponent: Opponent | null;
  /** The friend whose ghost this run races. */
  friend?: string | null;
}) {
  const raced = !friend && opponent && opponent !== 'reference' ? OPPONENT_LABEL[opponent] : null;
  if (!simulated && !foregroundOnly && !raced && !friend) return null;
  return (
    <View style={styles.row}>
      {simulated ? <Chip icon="wand.and.stars" text="SIMULATED" tone="warning" a11y="Simulated GPS, not a real run" /> : null}
      {foregroundOnly ? (
        <Chip icon="lock.open" text="KEEP APP OPEN" tone="warning" a11y="Only While Using location access: tracking stops if you lock the phone" />
      ) : null}
      {raced ? <Chip icon="flag.checkered" text={`VS ${raced.toUpperCase()}`} tone="ok" a11y={`Racing your ${raced.toLowerCase()}`} /> : null}
      {friend ? (
        <Chip icon="person.fill" text={`VS ${shortName(friend.toUpperCase(), TAG_NAME_MAX)}`} tone="ok" a11y={`Racing ${possessive(friend)} ghost`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  end: { justifyContent: 'flex-end' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
});
