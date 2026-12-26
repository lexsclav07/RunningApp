import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import { SENDER_MAX, cleanName, type PrimaryComparison } from '@/core';
import { importBackup, type Backup, type Settings } from '@/data';
import { hasSampleData, removeSampleData, seedSampleData } from '@/dev/sample-data';
import { pickBackup } from '@/services/backup-file';
import { shareBackup } from '@/services/export';
import { pickGhostFile } from '@/services/ghost-file';
import { getPermissionState, openAppSettings, type PermissionLevel } from '@/services/location';
import { useDb, useMutation, useQuery, useSettings } from '@/state/data-store';
import { queueIncomingGhost } from '@/state/incoming-ghost';
import { ListRow, ListSection, Screen, SegmentedControl, space, useTheme } from '@/ui';
import { PRIVACY_URL, SUPPORT_URL } from '@/ui/links';

const THRESHOLDS = [3, 5, 10, 15];
const COOLDOWNS = [20, 30, 60, 120];
const INTERVALS: Settings['checkpointInterval'][] = ['auto', 100, 250, 500, 1000];
const COUNTDOWNS: Settings['countdownSec'][] = [0, 3, 5];
const next = <T,>(xs: readonly T[], x: T) => xs[(xs.indexOf(x) + 1) % xs.length];

export default function SettingsScreen() {
  const [settings, save] = useSettings();
  const { colors } = useTheme();
  const db = useDb();
  const mutate = useMutation();
  const { data: sample } = useQuery('sample', hasSampleData);
  const [perm, setPerm] = useState<{ foreground: PermissionLevel; background: PermissionLevel } | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      getPermissionState().then(setPerm, () => undefined);
    }, []),
  );

  if (!settings) return <Screen>{null}</Screen>;

  const toggle = (key: keyof Settings, label: string) => (
    <Switch
      value={settings[key] as boolean}
      onValueChange={(v) => void save({ [key]: v })}
      trackColor={{ true: colors.accent }}
      accessibilityLabel={label}
    />
  );

  const location =
    perm === null ? '…' : perm.background === 'granted' ? 'Always' : perm.foreground === 'granted' ? 'While Using' : perm.foreground === 'denied' ? 'Off' : 'Not Set';

  const sampleAction = async () => {
    setBusy(true);
    try {
      await mutate((d) => (sample ? removeSampleData(d) : seedSampleData(d).then(() => undefined)));
    } catch (e) {
      Alert.alert(sample ? 'Could Not Remove Sample Data' : 'Could Not Load Sample Data', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    let backup: Backup;
    try {
      const picked = await pickBackup();
      if (picked === null) return;
      backup = picked;
    } catch (e) {
      Alert.alert('Can’t Restore This File', e instanceof Error ? e.message : String(e));
      return;
    }
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    Alert.alert(
      'Restore Backup?',
      `This backup has ${plural(backup.routes.length, 'route')} and ${plural(backup.runs.length, 'run')}. Anything already on this iPhone is kept.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: async () => {
            setBusy(true);
            try {
              const r = await mutate((d) => importBackup(d, backup));
              const added = r.routes + r.runs === 0 ? 'Nothing new to add.' : `Added ${plural(r.routes, 'route')} and ${plural(r.runs, 'run')}.`;
              const kept = r.alreadyHere > 0 ? ` ${r.alreadyHere} already on this iPhone ${r.alreadyHere === 1 ? 'was' : 'were'} kept as ${r.alreadyHere === 1 ? 'it was' : 'they were'}.` : '';
              const missing = r.incomplete > 0 ? ` ${plural(r.incomplete, 'route')} couldn’t be restored because ${r.incomplete === 1 ? 'its' : 'their'} first run is missing.` : '';
              Alert.alert('Backup Restored', `${added}${kept}${missing}`);
            } catch (e) {
              Alert.alert('Restore Failed', `Nothing was changed. ${e instanceof Error ? e.message : String(e)}`);
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  const editName = () =>
    Alert.prompt(
      'Your Name',
      'Friends see this name on the ghosts you send.',
      (text) => void save({ senderName: cleanName(text, SENDER_MAX) || null }),
      'plain-text',
      settings.senderName ?? '',
    );

  // the file picked goes through the same queue as one opened from Mail or AirDrop
  const importGhost = async () => {
    let uri: string | null;
    try {
      uri = await pickGhostFile();
    } catch (e) {
      Alert.alert('Can’t Open This Ghost', e instanceof Error ? e.message : String(e));
      return;
    }
    if (uri === null) return;
    queueIncomingGhost(uri);
    router.push('/import-ghost');
  };

  return (
    <Screen>
      <ListSection header="Feedback" footer="iOS plays no haptics while the app is in the background.">
        <ListRow title="Haptics" accessory={toggle('haptics', 'Haptics')} />
        <ListRow title="Spoken Cues" accessory={toggle('audioCues', 'Spoken cues')} />
      </ListSection>

      <ListSection
        header="Announce"
        footer="Choose what you hear and feel during a run. Route complete, off route and GPS warnings are always given, and so are Paused and Resumed when auto-pause stops the clock."
      >
        <ListRow title="Split Times" subtitle="Checkpoints, and each kilometre of a new route" accessory={toggle('cueSplits', 'Announce split times')} />
        <ListRow
          title="Ahead and Behind"
          subtitle="When you pass or drop behind, and when your target is at risk"
          accessory={toggle('cueStatusChanges', 'Announce ahead and behind changes')}
        />
        <ListRow title="Hills" subtitle="Climbs ahead and hill bests" accessory={toggle('cueHills', 'Announce hills')} />
        <ListRow
          title="Announce Changes Over"
          value={`${settings.cueThresholdSec} s`}
          numericValue
          onPress={() => void save({ cueThresholdSec: next(THRESHOLDS, settings.cueThresholdSec) })}
          accessibilityHint="Cycles through 3, 5, 10 and 15 seconds"
        />
        <ListRow
          title="Minimum Gap Between Changes"
          value={`${settings.cueCooldownSec} s`}
          numericValue
          onPress={() => void save({ cueCooldownSec: next(COOLDOWNS, settings.cueCooldownSec) })}
          accessibilityHint="Cycles through 20, 30, 60 and 120 seconds"
        />
      </ListSection>

      <ListSection
        header="Run Clock"
        footer="The countdown gives you a few seconds to get ready. Keep Ghost Pace open until Go. Auto-pause stops the clock about 2 seconds after you stand still (traffic lights, crossings) and restarts it when you move. Walking never pauses it. Runs recorded with auto-pause leave stops out, so compare them with runs recorded the same way."
      >
        <ListRow
          title="Countdown"
          value={settings.countdownSec > 0 ? `${settings.countdownSec} s` : 'Off'}
          numericValue
          onPress={() => void save({ countdownSec: next(COUNTDOWNS, settings.countdownSec) })}
          accessibilityHint="Cycles through off, 3 and 5 seconds"
        />
        <ListRow title="Auto-Pause" accessory={toggle('autoPause', 'Auto-pause at stops')} />
      </ListSection>

      <ListSection header="Pacing">
        <View style={styles.inset}>
          <SegmentedControl<PrimaryComparison>
            accessibilityLabel="Lead with"
            value={settings.defaultPrimary}
            onChange={(v) => void save({ defaultPrimary: v })}
            options={[
              { value: 'ghost', label: 'Lead with Ghost' },
              { value: 'baseline', label: 'Lead with Reference' },
            ]}
          />
        </View>
        <ListRow
          title="Checkpoints"
          value={settings.checkpointInterval === 'auto' ? 'Automatic' : `Every ${settings.checkpointInterval} m`}
          onPress={() => void save({ checkpointInterval: next(INTERVALS, settings.checkpointInterval) })}
          accessibilityHint="Cycles through automatic, 100, 250, 500 and 1000 metres"
        />
        <ListRow title="Units" value="Metric (km, min/km, m)" />
      </ListSection>

      <ListSection header="Display">
        <View style={styles.inset}>
          <SegmentedControl<Settings['appearance']>
            accessibilityLabel="Appearance"
            value={settings.appearance}
            onChange={(v) => void save({ appearance: v })}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </View>
        <ListRow title="Dark Run Screen" subtitle="Off follows the appearance above" accessory={toggle('runScreenAlwaysDark', 'Always use a dark run screen')} />
        <ListRow title="Keep Screen Awake During Runs" accessory={toggle('keepAwake', 'Keep screen awake during runs')} />
        <ListRow title="Lock Screen Live Activity" accessory={toggle('liveActivity', 'Lock Screen Live Activity')} />
      </ListSection>

      <ListSection
        header="Location"
        footer="Choose Always so runs keep recording with your iPhone locked. Location is used during runs, and to check GPS while the Run tab is open. Your runs leave this iPhone only in files you send: ghosts, GPX files and backups."
      >
        <ListRow title="Location Access" value={location} onPress={() => void openAppSettings()} />
      </ListSection>

      <ListSection header="Friends" footer="Your name goes with every ghost you send. To send one, open any of your runs and tap Send Ghost.">
        <ListRow title="Your Name" value={settings.senderName ?? 'Not Set'} onPress={editName} />
        <ListRow icon="square.and.arrow.down" title="Import Ghost…" onPress={() => void importGhost()} chevron={false} accent />
      </ListSection>

      <ListSection
        header="Data"
        footer="A backup holds every route and run with its raw GPS, and your friends’ ghosts, as one file you can keep in Files or iCloud Drive. Restoring only adds what’s missing. Sample data is a simulated route with five simulated runs and a friend’s ghost, marked “Sample”, so you can explore without running."
      >
        <ListRow
          icon="square.and.arrow.up"
          title="Export Backup"
          onPress={() => void shareBackup(db).catch((e: unknown) => Alert.alert('Export Failed', e instanceof Error ? e.message : String(e)))}
          chevron={false}
          accent
        />
        <ListRow icon="arrow.counterclockwise" title="Restore from Backup…" onPress={() => void restore()} chevron={false} accent disabled={busy} />
        <ListRow
          icon={sample ? 'trash' : 'tray.and.arrow.down'}
          title={sample ? 'Remove Sample Data' : 'Load Sample Data'}
          onPress={() => void sampleAction()}
          chevron={false}
          accent={!sample}
          destructive={!!sample}
          disabled={busy || sample === undefined}
        />
      </ListSection>

      <ListSection header="About">
        <ListRow title="Version" value={Constants.expoConfig?.version ?? '—'} />
        <ListRow title="Storage" value="On this iPhone only" />
        {/* In Safari, not an in-app browser, so the age rating's "Unrestricted Web Access" stays a clear No */}
        <ListRow title="Privacy Policy" onPress={() => void Linking.openURL(PRIVACY_URL).catch(() => undefined)} />
        <ListRow title="Support" onPress={() => void Linking.openURL(SUPPORT_URL).catch(() => undefined)} />
      </ListSection>
    </Screen>
  );
}

const styles = StyleSheet.create({ inset: { padding: space.s } });
