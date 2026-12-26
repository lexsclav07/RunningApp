import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';

import { SENDER_MAX, cleanName, formatDistance, formatFinish } from '@/core';
import { getRunEvents } from '@/data';
import { RouteShape } from '@/features/charts/Charts';
import { trackPoints } from '@/features/friends/track';
import { PRIVACY_NOTE } from '@/features/friends/words';
import { shareGhostFile } from '@/services/ghost-file';
import { useDb, useQuery, useRoute, useRunRecord, useSettings } from '@/state/data-store';
import { buildGhostFile, canSendRun } from '@/state/ghost-send';
import { HeaderButton, Icon, ListRow, ListSection, Screen, Text, space, type as typeScale, useTheme } from '@/ui';
import { formatDay } from '@/ui/dates';

/**
 * Sends one of your runs to a friend as a ghost file (spec §2). The first time it asks your name, which
 * friends see on your ghosts; Send saves it, builds the file and opens the share sheet. The screen closes
 * when the sheet does: iOS doesn't say whether anything was sent, so neither does the app.
 */
export default function SendGhost() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const db = useDb();
  const { colors } = useTheme();
  const [settings, save] = useSettings();
  const { data: run } = useRunRecord(runId);
  // the route goes in the file only when the run completed it
  const completed = !!run?.summary?.route?.completed && run.summary.route.finishSec !== null;
  const { data: route } = useRoute(completed ? (run?.routeId ?? undefined) : undefined);
  // without a route, the shape is the track itself
  const trackOf = run && !completed ? runId : undefined;
  const { data: events } = useQuery(`events:${trackOf}`, (d) => (trackOf ? getRunEvents(d, trackOf) : Promise.resolve(null)));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  // asked once: later sends use the name in Settings
  const first = settings !== undefined && settings.senderName === null;
  const sender = first ? cleanName(draft, SENDER_MAX) : (settings?.senderName ?? '');
  const sendable = !!run && canSendRun(run);

  const send = async () => {
    if (!sendable || !sender || busy) return;
    setBusy(true);
    try {
      if (first) await save({ senderName: sender });
      const { text, fileName } = await buildGhostFile(db, runId, sender);
      // resolves when the sheet closes, whether or not anything was sent
      await shareGhostFile(fileName, text, 'Send Ghost');
    } catch (e) {
      setBusy(false);
      Alert.alert('Can’t Send This Ghost', e instanceof Error ? e.message : String(e));
      return;
    }
    router.back();
  };

  const header = (
    <Stack.Screen
      options={{
        title: 'Send Ghost',
        headerLeft: () => <HeaderButton title="Cancel" onPress={() => router.back()} />,
        headerRight: () => <HeaderButton title="Send" bold disabled={!sendable || !sender || busy} onPress={() => void send()} />,
      }}
    />
  );
  if (!run || !settings) return <Screen>{header}</Screen>;

  const s = run.summary;
  const what = route ? `${route.name} · ${formatDistance(route.geometry.length)}` : formatDistance(s?.distance ?? run.distance ?? 0);
  const time = completed ? s!.route!.finishSec! : (s?.runSec ?? 0);
  const points = route ? route.geometry.points : events ? trackPoints(events) : [];

  return (
    <Screen>
      {header}
      <View style={styles.what}>
        <View style={styles.shape}>
          <RouteShape points={points} height={64} />
        </View>
        <View style={styles.whatText}>
          <Text variant="headline" numeric>
            {what}
          </Text>
          <Text variant="subheadline" color="secondaryLabel" numeric>
            {`${formatFinish(time)} · ${formatDay(run.startedAt)}`}
          </Text>
        </View>
      </View>
      {!sendable ? (
        <Text variant="subheadline" color="secondaryLabel" style={styles.note}>
          Only your own finished runs can be sent as a ghost.
        </Text>
      ) : first ? (
        <ListSection header="Your Name" footer="Friends see this name on your ghosts. You can change it in Settings.">
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => void send()}
            autoFocus
            autoCapitalize="words"
            autoCorrect={false}
            textContentType="givenName"
            returnKeyType="send"
            maxLength={SENDER_MAX * 2}
            placeholder="Your name"
            placeholderTextColor={colors.tertiaryLabel}
            accessibilityLabel="Your name"
            style={[typeScale.body, styles.field, { color: colors.label }]}
          />
        </ListSection>
      ) : (
        <ListSection>
          <ListRow title="From" value={settings.senderName ?? ''} />
        </ListSection>
      )}
      <View style={styles.privacy}>
        <Icon name="location.fill" size={15} color={colors.secondaryLabel} />
        <Text variant="footnote" color="secondaryLabel" style={styles.privacyText}>
          {PRIVACY_NOTE}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  what: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.xl },
  shape: { width: 80 },
  whatText: { flex: 1, gap: space.xxs },
  note: { paddingHorizontal: space.l, paddingBottom: space.xl },
  field: { minHeight: 44, paddingHorizontal: space.l, paddingVertical: space.s },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: space.s, paddingHorizontal: space.l, paddingTop: space.xs },
  privacyText: { flex: 1 },
});
