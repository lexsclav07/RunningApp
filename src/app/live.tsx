import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ComponentProps } from 'react';
import { ActionSheetIOS, Alert, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  formatClock,
  formatDelta,
  formatDistance,
  formatPace,
  primaryReading,
  type LiveSnapshot,
} from '@/core';
import type { Settings } from '@/data';
import { Countdown } from '@/features/run/Countdown';
import { GapHero, PausedPill } from '@/features/run/GapHero';
import { MetricCell, topMetricSize } from '@/features/run/MetricCell';
import { RunControls } from '@/features/run/RunControls';
import { RunTags, StatusChips } from '@/features/run/StatusChips';
import { ghostLabel, raceName, type RaceName } from '@/features/run/labels';
import { feedbackService } from '@/services/feedback';
import { runController } from '@/state/controller-instance';
import { useSettings } from '@/state/data-store';
import { getPendingStart, setPendingStart } from '@/state/pending-start';
import { useRun } from '@/state/use-run';
import { Button, EmptyState, ForceDark, GhostMark, Icon, Text, fonts, numeric, space, useTheme } from '@/ui';

const HILL_RESULT_SEC = 20;
/** Shares of a metric row, the left column being 1: room for a clock with hours, and for a split with its distance. */
const MIDDLE = 1.1;
const RIGHT = 1.2;
/** How far a recording's numbers follow Dynamic Type: its two columns leave them room. */
const RECORD_GROW = 1.3;
/** From this pace (s per km) on the digits need the unit's place in a row of three. */
const SLOW_PACE = 600;

/** Why the live comparison can't be trusted right now, in plain words (null when it can). */
function unreliableReason(s: LiveSnapshot): string | null {
  const r = s.route;
  if (!r || r.reliable) return null;
  // a race by distance has no route: before its first fix it only waits for GPS
  if (r.match === 'acquiring') return s.mode === 'distance' ? 'Waiting for GPS' : 'Head to the route start';
  if (r.match === 'offRoute') return 'Off route · comparison paused';
  if (r.match === 'lost' || s.gps.quality === 'none') return 'GPS signal lost';
  if (s.gps.quality === 'poor') return 'Weak GPS · readings may jump';
  return 'Waiting for GPS';
}

/** "3.72 km" as a value and its unit. */
function distanceParts(m: number): { value: string; unit: string } {
  const [value, unit] = formatDistance(m).split(' ');
  return { value, unit };
}

/** A pace with its unit, or a quiet dash without one. `narrow`: it leaves out the unit rather than shrink. */
function PaceCell({ pace, narrow, ...cell }: Omit<ComponentProps<typeof MetricCell>, 'value' | 'unit'> & { pace: number | null; narrow?: boolean }) {
  if (pace === null) return <MetricCell {...cell} value="—" tone="secondary" />;
  const value = formatPace(pace);
  const tight = narrow && Math.round(pace) >= SLOW_PACE;
  return <MetricCell {...cell} value={value} unit={tight ? undefined : '/km'} accessibilityLabel={`${cell.label} ${value} /km`} />;
}

function confirmFinish(onFinish: () => void, onDiscard: () => void) {
  const discard = () =>
    Alert.alert('Discard This Run?', 'It will be deleted and not saved to your history.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onDiscard },
    ]);
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Finish Run', 'Discard Run', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2, title: 'End this run?' },
      (i) => (i === 0 ? onFinish() : i === 1 ? discard() : undefined),
    );
  } else {
    Alert.alert('End This Run?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: discard },
      { text: 'Finish', onPress: onFinish },
    ]);
  }
}

/** The run screen is dark by default (Settings › Dark Run Screen); otherwise it follows the system. */
export default function LiveRun() {
  const [settings] = useSettings();
  return (
    <ForceDark value={settings?.runScreenAlwaysDark ?? true}>
      <RunStatusBar />
      <LiveRunBody settings={settings} />
    </ForceDark>
  );
}

/**
 * Light status bar text on a dark run screen. iOS asks a full-screen modal for its own status bar style,
 * so the screen option sets it; expo-status-bar's doesn't reach it there.
 */
function RunStatusBar() {
  const { dark } = useTheme();
  const style = dark ? 'light' : 'dark';
  return (
    <>
      <Stack.Screen options={{ statusBarStyle: style }} />
      <StatusBar style={style} />
    </>
  );
}

/** Opened with no run: from the Live Activity of a run that has ended, or left behind by another run screen. */
function NoRun() {
  const { colors } = useTheme();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={[styles.flex, styles.noRun, { backgroundColor: colors.background }]}>
      <EmptyState
        icon={<GhostMark size={56} color={colors.secondaryLabel} />}
        title="No Run in Progress"
        message="Start your next run from the Run tab."
        action={<Button size="large" title="Close" onPress={close} />}
      />
    </View>
  );
}

function LiveRunBody({ settings }: { settings: Settings | undefined }) {
  const run = useRun();
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  // a run waiting for its countdown (set by the Run tab just before opening this screen)
  const [pending, setPending] = useState(getPendingStart);
  // the screen is on its way out (finish, discard, cancel), so the run ending here is no news
  const [leaving, setLeaving] = useState(false);
  // with no run and nothing to count down: whether there is no run to recover either
  const [noRun, setNoRun] = useState(false);
  const s = run.snapshot;
  const idle = run.status !== 'active' || !s;

  useEffect(() => {
    if (!idle || pending || leaving) return;
    let live = true;
    runController.recover().then(
      (found) => live && setNoRun(!found),
      () => live && setNoRun(true),
    );
    return () => {
      live = false;
    };
  }, [idle, pending, leaving]);

  if (idle) {
    if (pending) {
      // the count waits for the settings, so its first number is spoken and felt too
      if (!settings) return <View style={[styles.flex, { backgroundColor: colors.background }]} />;
      const go = () => {
        setPendingStart(null);
        pending.begin().then(
          () => setPending(null),
          (e: unknown) => {
            setLeaving(true);
            setPending(null);
            Alert.alert('Could Not Start', e instanceof Error ? e.message : String(e));
            router.back();
          },
        );
      };
      const cancel = () => {
        setPendingStart(null);
        setLeaving(true);
        setPending(null);
        router.back();
      };
      return (
        <Countdown
          seconds={pending.countdownSec}
          title={pending.title}
          onTick={(n) => feedbackService.countdown(n, settings)}
          onDone={go}
          onCancel={cancel}
        />
      );
    }
    if (noRun && !leaving) return <NoRun />;
    return <View style={[styles.flex, { backgroundColor: colors.background }]} />;
  }

  const r = s.route;
  const primary = primaryReading(s);
  const friend = run.friend;
  const name: RaceName = friend ? { friend: friend.name } : raceName(primary?.kind ?? 'ghost', run.targetFinishSec !== null);
  // Anywhere: no route, so no route chip; at the friend's distance the race is over and the run records on
  const anywhere = s.mode === 'distance';
  const paused = s.phase === 'paused' ? 'Paused' : s.autoPaused ? 'Auto-paused' : null;

  // the controller publishes idle before these return
  const finish = async () => {
    setLeaving(true);
    try {
      const { runId } = await runController.finish();
      router.replace({ pathname: '/summary/[runId]', params: { runId } });
    } catch (e) {
      setLeaving(false);
      Alert.alert('Could Not Save', e instanceof Error ? e.message : String(e));
    }
  };
  const discard = async () => {
    setLeaving(true);
    await runController.discard();
    router.dismissAll();
  };

  const required = r?.required;
  const requiredCell =
    !required || required.status === 'unavailable'
      ? { value: '—', tone: 'secondary' as const }
      : required.status === 'ok'
        ? { value: formatPace(required.secPerKm), tone: 'label' as const }
        : { value: required.status === 'missed' ? 'MISSED' : 'AT RISK', tone: 'warning' as const };
  const climb = r?.upcomingClimb && r.upcomingClimb.distanceTo <= 250 ? r.upcomingClimb : null;
  // a climb's result stays up for 20 s of run time after its top
  const hillResult = r?.lastClimb && s.runSec - r.lastClimb.topSec <= HILL_RESULT_SEC ? r.lastClimb : null;

  const tall = height >= 700;
  // a recording has two columns, with room for any clock
  const size = topMetricSize(width, r ? s.runSec : 0);

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
        <View style={styles.top}>
          <View style={styles.title}>
            <Text variant="headline" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2} style={styles.name}>
              {run.routeName}
            </Text>
            <StatusChips gps={s.gps.quality} accuracy={s.gps.accuracy} match={anywhere ? null : (r?.match ?? null)} />
          </View>
          <RunTags simulated={run.source === 'simulated'} foregroundOnly={run.tracking === 'foreground'} opponent={run.opponent} friend={friend?.name} />
        </View>

        <View style={[styles.hero, tall && styles.tallHero]}>
          {r ? (
            <GapHero
              reading={primary?.reading ?? null}
              name={name}
              label={ghostLabel({
                name,
                targetSec: run.targetFinishSec,
                referenceSec: friend ? friend.finishSec : run.referenceFinishSec,
                opponent: run.opponent ?? 'reference',
                distance: anywhere && friend ? friend.distance : null,
                simulated: friend?.simulated,
              })}
              trail={run.trail}
              scale={run.gapScale}
              reliable={r.reliable}
              reason={unreliableReason(s)}
              lastPass={run.lastPass}
              runSec={s.runSec}
              paused={paused}
              over={anywhere && r.finishedSec !== null}
              onSwitch={r.ghost && r.baseline ? () => runController.setPrimary(primary?.kind === 'ghost' ? 'baseline' : 'ghost') : undefined}
            />
          ) : (
            <View style={styles.record}>
              <GhostMark size={56} color={colors.secondaryLabel} />
              <View style={styles.clockBox} accessible accessibilityLabel={`Run time ${formatClock(s.runSec)}. Recording new route. This run becomes your ghost.`}>
                <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15} style={[styles.clock, numeric, { color: colors.label }]}>
                  {formatClock(s.runSec)}
                </Text>
                <Text variant="headline" weight="700" color="aheadText" align="center" maxFontSizeMultiplier={1.2} style={styles.recording}>
                  RECORDING NEW ROUTE
                </Text>
                <Text variant="subheadline" color="secondaryLabel" align="center" maxFontSizeMultiplier={1.3} style={styles.promise}>
                  This run becomes your ghost.
                </Text>
              </View>
              {paused ? <PausedPill label={paused} /> : null}
            </View>
          )}
        </View>

        {r ? (
          <View style={styles.grid}>
            <View style={styles.row}>
              <PaceCell label="Pace" pace={s.paceSecPerKm} size={size} tone="accent" narrow />
              <MetricCell label="Time" value={formatClock(s.runSec)} size={size} flex={MIDDLE} />
              <MetricCell label="Left" {...distanceParts(r.remaining)} size={size} flex={RIGHT} accessibilityLabel={`Remaining ${formatDistance(r.remaining)}`} />
            </View>
            <View style={styles.row}>
              <MetricCell label="Distance" {...distanceParts(s.distance)} />
              {run.targetFinishSec !== null ? (
                <MetricCell label="Required" value={requiredCell.value} unit={required?.status === 'ok' ? '/km' : undefined} tone={requiredCell.tone} flex={MIDDLE} />
              ) : (
                <MetricCell label="Est. Finish" value={r.projectedFinishSec !== null ? formatClock(r.projectedFinishSec) : '—'} flex={MIDDLE} />
              )}
              {r.nextCheckpoint ? (
                <MetricCell
                  label="Next Split"
                  value={formatClock(r.nextCheckpoint.targetSplit)}
                  unit={`in ${formatDistance(r.nextCheckpoint.distanceTo)}`}
                  flex={RIGHT}
                  accessibilityLabel={`Next split target ${formatClock(r.nextCheckpoint.targetSplit)}, in ${formatDistance(r.nextCheckpoint.distanceTo)}`}
                />
              ) : (
                <PaceCell label="Avg Pace" pace={s.avgPaceSecPerKm} flex={RIGHT} />
              )}
            </View>
          </View>
        ) : (
          <View style={styles.grid}>
            <View style={styles.row}>
              <PaceCell label="Pace" pace={s.paceSecPerKm} size={size} tone="accent" grow={RECORD_GROW} />
              <MetricCell label="Distance" {...distanceParts(s.distance)} size={size} grow={RECORD_GROW} />
            </View>
            <View style={styles.row}>
              <PaceCell label="Avg Pace" pace={s.avgPaceSecPerKm} grow={RECORD_GROW} />
              <MetricCell label="Moving" value={formatClock(s.movingSec)} grow={RECORD_GROW} />
            </View>
          </View>
        )}

        <View style={styles.notice}>
          {hillResult ? (
            <View
              style={[styles.pill, { backgroundColor: colors.fill }]}
              accessible
              accessibilityLabel={
                hillResult.isBest
                  ? `Best on this hill, ${formatClock(hillResult.sec)}`
                  : `Hill in ${formatClock(hillResult.sec)}${hillResult.bestSec !== null ? `, best ${formatClock(hillResult.bestSec)}` : ''}`
              }
            >
              <Icon name={hillResult.isBest ? 'star.fill' : 'mountain.2.fill'} size={13} color={hillResult.isBest ? colors.aheadText : colors.secondaryLabel} />
              <Text variant="footnote" weight="700" numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.pillText, numeric, { color: hillResult.isBest ? colors.aheadText : colors.label }]}>
                {hillResult.isBest
                  ? `BEST ON THIS HILL · ${formatClock(hillResult.sec)} · ${formatDelta((hillResult.bestSec ?? hillResult.sec) - hillResult.sec)}`
                  : `HILL ${formatClock(hillResult.sec)}${hillResult.bestSec !== null ? ` · BEST ${formatClock(hillResult.bestSec)}` : ''}`}
              </Text>
            </View>
          ) : climb ? (
            <View
              style={[styles.pill, { backgroundColor: colors.fill }]}
              accessible
              accessibilityLabel={`Hill ahead in ${formatDistance(climb.distanceTo)}, ${Math.round(climb.climb.gain)} metres up${climb.bestSec !== null ? `, your best ${formatClock(climb.bestSec)}` : ''}`}
            >
              <Icon name="mountain.2.fill" size={13} color={colors.behindText} />
              <Text variant="footnote" weight="700" numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.pillText, numeric]}>
                HILL AHEAD · {formatDistance(climb.distanceTo)} · ↑{Math.round(climb.climb.gain)} m
                {climb.bestSec !== null ? ` · BEST ${formatClock(climb.bestSec)}` : ''}
              </Text>
            </View>
          ) : r?.ghost && r.projectedFinishSec !== null ? (
            <Text variant="footnote" color="secondaryLabel" numeric numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>
              Projected finish {formatClock(r.projectedFinishSec)} (estimate)
            </Text>
          ) : null}
        </View>

        <View style={[styles.controls, tall && styles.tallControls]}>
          <RunControls
            phase={s.phase}
            onPause={() => void runController.pause()}
            onResume={() => void runController.resume()}
            onFinish={() => confirmFinish(() => void finish(), () => void discard())}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  noRun: { justifyContent: 'center' },
  top: { paddingHorizontal: space.xl, paddingTop: space.s, gap: space.xs + 2 },
  title: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.m },
  name: { flexShrink: 1 },
  hero: { flex: 1, paddingHorizontal: space.xl, paddingTop: space.xs },
  tallHero: { paddingTop: space.l },
  record: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m },
  // full width, so a clock with hours shrinks to fit
  clockBox: { alignSelf: 'stretch' },
  clock: { fontFamily: fonts.rounded, fontSize: 92, lineHeight: 100, fontWeight: '600', textAlign: 'center' },
  recording: { letterSpacing: 1.4 },
  promise: { marginTop: space.xs },
  grid: { paddingHorizontal: space.xl, paddingTop: space.l, gap: space.m },
  row: { flexDirection: 'row', gap: space.s + 2 },
  notice: { minHeight: 32, alignItems: 'center', justifyContent: 'center', marginTop: space.s, paddingHorizontal: space.xl },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, paddingHorizontal: space.m, paddingVertical: space.xs + 2, borderRadius: 999, maxWidth: '100%' },
  pillText: { flexShrink: 1 },
  controls: { paddingTop: space.s, paddingBottom: space.m },
  // clear of the hill pill above, which is as round as the buttons
  tallControls: { paddingTop: space.l },
});
