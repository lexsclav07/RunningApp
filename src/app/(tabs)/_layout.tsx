import { NativeTabs } from 'expo-router/native-tabs';

import { useTheme } from '@/ui';

export default function TabsLayout() {
  const { colors } = useTheme();
  // On iOS 18 and earlier the tab bar turns clear whenever iOS thinks the content is at its end,
  // including when it can't find the screen's scroll view (likelier here, as each tab is a nested
  // Stack), so rows showed through the tab labels mid-list. This keeps the standard blurred bar.
  // iOS 26 draws the bar itself and ignores the prop (Expo Router docs, Native Tabs, "Common problems").
  return (
    <NativeTabs tintColor={colors.accent} disableTransparentOnScrollEdge>
      <NativeTabs.Trigger name="(run)">
        <NativeTabs.Trigger.Label>Run</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'figure.run', selected: 'figure.run' }} md="directions_run" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="routes">
        <NativeTabs.Trigger.Label>Routes</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'map', selected: 'map.fill' }} md="map" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="history">
        <NativeTabs.Trigger.Label>History</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'chart.line.uptrend.xyaxis', selected: 'chart.line.uptrend.xyaxis' }} md="show_chart" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
