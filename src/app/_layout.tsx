// Must run first: defines the background location task before anything renders (see the file header).
import '@/services/location-task';

import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Appearance, View, useColorScheme } from 'react-native';

import { sweepGhostInbox } from '@/services/ghost-file';
import { runController } from '@/state/controller-instance';
import { DataProvider, useDb, useSettings } from '@/state/data-store';
import { queuedGhosts } from '@/state/incoming-ghost';
import { launchScreen } from '@/state/launch';
import { palettes } from '@/ui';

/**
 * The tabs are always under the other screens, also when a link opens one of them directly (the Live
 * Activity opens /live): closing or finishing it then lands on the tabs, never on a screen with no way out.
 */
export const unstable_settings = { anchor: '(tabs)' };

function navTheme(dark: boolean) {
  const base = dark ? DarkTheme : DefaultTheme;
  const p = palettes[dark ? 'dark' : 'light'];
  return {
    ...base,
    colors: { ...base.colors, primary: p.accent, background: p.background, card: p.background, text: p.label, border: p.separator },
  };
}

function RootStack() {
  const db = useDb();
  const [settings] = useSettings();
  const scheme = useColorScheme();
  const appearance = settings?.appearance;

  useEffect(() => {
    if (appearance) Appearance.setColorScheme(appearance === 'system' ? 'auto' : appearance);
  }, [appearance]);

  // A run interrupted by a crash or iOS termination resumes where it left off; a recording the app was
  // ended on before it got its name asks for one again.
  useEffect(() => {
    launchScreen(() => runController.recover(), db).then(
      (href) => href && router.push(href),
      () => undefined,
    );
    // ghost files iOS left in Documents/Inbox (backed up to iCloud) that aren't waiting to open: the app
    // was ended before reading them. A file opening this launch was queued before this first render.
    sweepGhostInbox(queuedGhosts());
  }, [db]);

  // A run recovered without location access picks GPS up again once it's allowed (back from Settings).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void runController.retryTracking());
    return () => sub.remove();
  }, []);

  return (
    <ThemeProvider value={navTheme(scheme === 'dark')}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="live" options={{ presentation: 'fullScreenModal', gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="summary/[runId]" options={{ presentation: 'modal', gestureEnabled: false }} />
        <Stack.Screen
          name="target"
          options={{ presentation: 'formSheet', headerShown: true, title: 'Ghost Target', sheetAllowedDetents: [0.8, 1], sheetGrabberVisible: true }}
        />
        <Stack.Screen name="select-route" options={{ presentation: 'modal', headerShown: true, title: 'Choose Route' }} />
        <Stack.Screen name="run/[runId]" options={{ presentation: 'modal' }} />
        {/* modals, not form sheets: on the SE a sheet's detents cut off its buttons (spec §2, §4) */}
        <Stack.Screen name="import-ghost" options={{ presentation: 'modal', headerShown: true }} />
        <Stack.Screen name="send-ghost/[runId]" options={{ presentation: 'modal', headerShown: true }} />
        <Stack.Screen name="ghost/[ghostId]" options={{ presentation: 'modal', headerShown: true }} />
      </Stack>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <DataProvider fallback={<View style={{ flex: 1, backgroundColor: palettes[scheme === 'dark' ? 'dark' : 'light'].background }} />}>
      <RootStack />
    </DataProvider>
  );
}
