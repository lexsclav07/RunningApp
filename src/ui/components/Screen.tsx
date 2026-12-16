import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { space } from '../theme';
import { useTheme } from '../use-theme';
import { Text } from './Text';

/**
 * Scrolling screen body under a native large-title header (contentInsetAdjustmentBehavior lets the
 * title collapse on scroll and keeps content clear of the tab bar).
 *
 * iOS finds the scroll view that drives the large title, the tab bar's look and tap-to-top by
 * following first subviews, so the ScrollView stays the first child, and the wrapper keeps
 * collapsable={false} so Fabric never flattens it away (Expo Router docs, Stack and Native Tabs,
 * "Common problems"). The clear tab bar over content on iOS 18 is fixed separately, by
 * disableTransparentOnScrollEdge in src/app/(tabs)/_layout.tsx.
 */
export function Screen({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View collapsable={false} style={[styles.flex, { backgroundColor: colors.background }]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}

/** Centred message for empty lists, under an optional picture. */
export function EmptyState({ icon, title, message, action }: { icon?: ReactNode; title: string; message: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      {icon ? <View style={styles.emptyIcon}>{icon}</View> : null}
      <Text variant="title3" align="center">
        {title}
      </Text>
      <Text variant="subheadline" color="secondaryLabel" align="center">
        {message}
      </Text>
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  );
}

/** Small pill label (e.g. "Sample", "SIMULATED"). */
export function Badge({ label, tone = 'neutral', forceDark }: { label: string; tone?: 'neutral' | 'accent' | 'warning'; forceDark?: boolean }) {
  const { colors } = useTheme(forceDark);
  const fg = tone === 'accent' ? colors.aheadText : tone === 'warning' ? colors.behindText : colors.secondaryLabel;
  return (
    <View style={[styles.badge, { backgroundColor: colors.fill }]}>
      <Text variant="caption2" weight="700" style={{ color: fg, letterSpacing: 0.5 }}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingTop: space.s, paddingBottom: space.huge },
  empty: { alignItems: 'center', gap: space.s, paddingHorizontal: space.xxxl, paddingVertical: space.huge },
  emptyIcon: { marginBottom: space.m },
  emptyAction: { marginTop: space.l, alignSelf: 'stretch' },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, alignSelf: 'flex-start' },
});
