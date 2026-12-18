import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View, type SwitchProps, type ViewStyle } from 'react-native';
import type { SymbolViewProps } from 'expo-symbols';

import { HIT, radius, space } from '../theme';
import { useTheme } from '../use-theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Inset-grouped section, as in Settings.app: optional header, rounded surface, hairline separators. */
/** A grouped-list section title on its own (for content that isn't a list, such as tiles). */
export function SectionHeader({ title, inset = true }: { title: string; inset?: boolean }) {
  return (
    <Text variant="footnote" color="secondaryLabel" style={[styles.header, inset && styles.headerInset]} accessibilityRole="header">
      {title.toUpperCase()}
    </Text>
  );
}

export function ListSection({ header, footer, children, style }: { header?: string; footer?: ReactNode; children: ReactNode; style?: ViewStyle }) {
  const { colors } = useTheme();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[styles.section, style]}>
      {header ? <SectionHeader title={header} inset={false} /> : null}
      <View style={[styles.group, { backgroundColor: colors.surface }]}>
        {rows.map((row, i) => (
          <Fragment key={row.key ?? i}>
            {i > 0 ? <View style={[styles.separator, { backgroundColor: colors.separator }]} /> : null}
            {row}
          </Fragment>
        ))}
      </View>
      {footer ? (
        typeof footer === 'string' ? (
          <Text variant="footnote" color="secondaryLabel" style={styles.footer}>
            {footer}
          </Text>
        ) : (
          <View style={styles.footer}>{footer}</View>
        )
      ) : null}
    </View>
  );
}

export interface ListRowProps {
  title: string;
  subtitle?: string;
  value?: string;
  /** Monospaced digits for the value. */
  numericValue?: boolean;
  icon?: SymbolViewProps['name'];
  iconColor?: string;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  accent?: boolean;
  accessory?: ReactNode;
  disabled?: boolean;
  /** What VoiceOver says after the title, subtitle and value, for an accessory that shows something. */
  accessoryLabel?: string;
  accessibilityHint?: string;
}

/**
 * The props of a Switch given as a row's accessory. VoiceOver reads the row as one element and can't reach
 * the switch inside it, so the row stands in for the switch, as a cell in Settings.app does.
 */
function switchOf(accessory: ReactNode): SwitchProps | null {
  return isValidElement<SwitchProps>(accessory) && accessory.type === Switch ? accessory.props : null;
}

export function ListRow({
  title,
  subtitle,
  value,
  numericValue,
  icon,
  iconColor,
  onPress,
  chevron = !!onPress,
  destructive,
  accent,
  accessory,
  disabled,
  accessoryLabel,
  accessibilityHint,
}: ListRowProps) {
  const { colors } = useTheme();
  const label = [title, subtitle, value, accessoryLabel].filter(Boolean).join(', ');
  const titleColor = destructive ? colors.danger : accent ? colors.accent : colors.label;
  const content = (pressed: boolean) => (
    <View style={[styles.row, pressed && { backgroundColor: colors.fill }, disabled && { opacity: 0.4 }]}>
      {icon ? (
        <View style={styles.icon}>
          <Icon name={icon} color={iconColor ?? (destructive ? colors.danger : colors.accent)} size={20} />
        </View>
      ) : null}
      <View style={styles.rowText}>
        <Text variant="body" style={{ color: titleColor }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="footnote" color="secondaryLabel">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text variant="body" color="secondaryLabel" numeric={numericValue} numberOfLines={1} style={styles.value}>
          {value}
        </Text>
      ) : null}
      {accessory}
      {chevron ? <Icon name="chevron.right" size={13} weight="semibold" color={colors.tertiaryLabel} fallback="›" /> : null}
    </View>
  );
  if (!onPress) {
    const toggle = switchOf(accessory);
    const off = !!(disabled || toggle?.disabled);
    return (
      <View
        accessible
        accessibilityLabel={label}
        {...(toggle && {
          accessibilityRole: 'switch',
          accessibilityState: { checked: !!toggle.value, disabled: off },
          onAccessibilityTap: () => {
            if (!off) toggle.onValueChange?.(!toggle.value);
          },
        })}
      >
        {content(false)}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
    >
      {({ pressed }) => content(pressed)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: space.l, marginBottom: space.xxl },
  header: { marginLeft: space.l, marginBottom: space.xs + 2 },
  headerInset: { marginLeft: space.l * 2 },
  footer: { marginHorizontal: space.l, marginTop: space.xs + 2 },
  group: { borderRadius: radius.s, overflow: 'hidden', borderCurve: 'continuous' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: space.l },
  row: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingVertical: space.s + 3, gap: space.m },
  icon: { width: 28, alignItems: 'center' },
  rowText: { flex: 1, gap: 1 },
  value: { flexShrink: 1, textAlign: 'right' },
});
