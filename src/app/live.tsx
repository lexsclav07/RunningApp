import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ActionSheetIOS, Alert, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  formatClock,
  formatDelta,
  formatDistance,
  formatPace,
  type LiveSnapshot,
  type PrimaryComparison,
} from '@/core';
import type { Settings } from '@/data';
import { Countdown } from '@/features/run/Countdown';
import { DeltaHero } from '@/features/run/DeltaHero';
import { DivergingBar } from '@/features/run/DivergingBar';
import { MetricCell } from '@/features/run/MetricCell';
import { RunControls } from '@/features/run/RunControls';
import { StatusChips } from '@/features/run/StatusChips';
import { feedbackService } from '@/services/feedback';
import { runController } from '@/state/controller-instance';
import { useSettings } from '@/state/data-store';
import { OPPONENT_LABEL } from '@/state/opponent';
import { getPendingStart, setPendingStart } from '@/state/pending-start';
import { useRun } from '@/state/use-run';
import { Badge, ForceDark, Icon, Text, fonts, numeric, space, useTheme } from '@/ui';

const HILL_RESULT_SEC = 20;

/** Why the live comparison can't be trusted right now, in plain words (null when it can). */
function unreliableReason(s: LiveSnapshot): string | null {
  const r = s.route;
  if (!r || r.reliable) return null;
  if (r.match === 'acquiring') return 'Head to the route start';
  if (r.match === 'offRoute') return 'Off route · comparison paused';
  if (r.match === 'lost' || s.gps.quality === 'none') return 'GPS signal lost';
  if (s.gps.quality === 'poor') return 'Weak GPS · readings may jump';
  return 'Waiting for GPS';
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
      <LiveRunBody settings={settings} />
    </ForceDark>
  );
}

function LiveRunBody({ settings }: { settings: Settings | undefined }) {
  const run = useRun();
  const { colors, dark } = useTheme();
  // a run waiting for its countdown (set by the Run tab just before opening this screen)
  const [pending, setPending] = useState(getPendingStart);
  const s = run.snapshot;

  if (run.status !== 'active' || !s) {
    if (pending) {
      const go = () => {
        setPendingStart(null);
        pending.begin().then(
          () => setPending(null),
          (e: unknown) => {
            setPending(null);
            Alert.alert('Could Not Start', e instanceof Error ? e.message : String(e));
            router.back();
          },
        );
      };
      const cancel = () => {
        setPendingStart(null);
        setPending(null);
        router.back();
      };
      return (
        <>
          <StatusBar style={dark ? 'light' : 'dark'} />
          <Countdown
            seconds={pending.countdownSec}
            title={pending.title}
            onTick={(n) => settings && feedbackService.countdown(n, settings)}
            onDone={go}
            onCancel={cancel}
          />
        </>
      );
    }
    return <View style={[styles.flex, { backgroundColor: colors.background }]} />;
  }

  const r = s.route;
  const kind: PrimaryComparison = r?.primary === 'ghost' && r.ghost ? 'ghost' : 'baseline';
  const reading = r ? (kind === 'ghost' ? r.ghost : r.baseline) : null;
  const scale = run.barScale;
  const reason = unreliableReason(s);
  const canSwitch = !!(r?.ghost && r.baseline);

  const finish = async () => {
    try {
      const { runId } = await runController.finish();
      router.replace({ pathname: '/summary/[runId]', params: { runId } });
    } catch (e) {
      Alert.alert('Could Not Save', e instanceof Error ? e.message : String(e));
    }
  };
  const discard = async () => {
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

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <SafeAreaView style={styles.flex} edges={['top', 'bottom']}>
        <View style={styles.top}>
          <View style={styles.title}>
            <Text variant="headline" numberOfLines={1}>
              {run.routeName}
            </Text>
            {s.phase === 'paused' ? <Badge label="Paused" tone="warning" /> : null}
            {s.autoPaused ? <Badge label="Auto-paused" tone="warning" /> : null}
            {run.mode === 'record' ? <Badge label="Recording route" tone="accent" /> : null}
            {run.opponent && run.opponent !== 'reference' ? <Badge label={`vs ${OPPONENT_LABEL[run.opponent]}`} tone="accent" /> : null}
          </View>
          <StatusChips
            gps={s.gps.quality}
            accuracy={s.gps.accuracy}
            match={r?.match ?? null}
            simulated={run.source === 'simulated'}
            foregroundOnly={run.tracking === 'foreground'}
          />
        </View>

        {r ? (
          <View style={styles.hero}>
            <DeltaHero reading={reading} kind={kind} reliable={r.reliable} reason={reason} />
            <View style={styles.bar}>
              <DivergingBar
                advantage={reading?.advantage ?? null}
                scale={scale}
                kind={kind}
                dimmed={!r.reliable && reading !== null}
                onPress={canSwitch ? () => runController.setPrimary(kind === 'ghost' ? 'baseline' : 'ghost') : undefined}
              />
            </View>
          </View>
        ) : (
          <View style={styles.hero} accessible accessibilityLabel={`Run time ${formatClock(s.runSec)}`}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.clock, numeric, { color: colors.label }]}>
              {formatClock(s.runSec)}
            </Text>
            <Text variant="subheadline" weight="700" color="accent" style={styles.recording}>
              RECORDING NEW ROUTE
            </Text>
          </View>
        )}

        <View style={styles.grid}>
          <View style={styles.row}>
            <MetricCell label="Pace" value={formatPace(s.paceSecPerKm)} unit="/km" size="l" tone="accent" />
            {r?.nextCheckpoint ? (
              <MetricCell
                label="Next Split"
                value={formatClock(r.nextCheckpoint.targetSplit)}
                unit={`in ${formatDistance(r.nextCheckpoint.distanceTo)}`}
                align="right"
                accessibilityLabel={`Next split target ${formatClock(r.nextCheckpoint.targetSplit)}, in ${formatDistance(r.nextCheckpoint.distanceTo)}`}
              />
            ) : (
              <MetricCell label="Avg Pace" value={formatPace(s.avgPaceSecPerKm)} unit="/km" align="right" />
            )}
          </View>
          <View style={[styles.rule, { backgroundColor: colors.separator }]} />
          <View style={styles.row}>
            <MetricCell label={r ? 'Time' : 'Distance'} value={r ? formatClock(s.runSec) : formatDistance(s.distance)} />
            <MetricCell
              label={r ? 'Distance' : 'Moving'}
              value={r ? formatDistance(s.distance) : formatClock(s.movingSec)}
              align="right"
            />
          </View>
          {r ? (
            <>
              <View style={[styles.rule, { backgroundColor: colors.separator }]} />
              <View style={styles.row}>
                <MetricCell label="Remaining" value={formatDistance(r.remaining)} size="s" tone="secondary" />
                {r.ghost ? (
                  <MetricCell label="Required" value={requiredCell.value} unit={required?.status === 'ok' ? '/km' : undefined} size="s" tone={requiredCell.tone} align="right" />
                ) : (
                  <MetricCell
                    label="Est. Finish"
                    value={r.projectedFinishSec !== null ? formatClock(r.projectedFinishSec) : '—'}
                    size="s"
                    tone="secondary"
                    align="right"
                  />
                )}
              </View>
            </>
          ) : null}
        </View>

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
              <Icon name={hillResult.isBest ? 'star.fill' : 'mountain.2.fill'} size={13} color={hillResult.isBest ? colors.accent : colors.secondaryLabel} />
              <Text variant="footnote" weight="700" style={[numeric, { color: hillResult.isBest ? colors.accent : colors.label }]}>
                {hillResult.isBest
                  ? `BEST ON THIS HILL · ${formatClock(hillResult.sec)} · ${formatDelta((hillResult.bestSec ?? hillResult.sec) - hillResult.sec)}`
                  : `HILL ${formatClock(hillResult.sec)}${hillResult.bestSec !== null ? ` · BEST ${formatClock(hillResult.bestSec)}` : ''}`}
              </Text>
            </View>
          ) : climb ? (
            <View
              style={[styles.pill, { backgroundColor: colors.fill }]}
              accessible
              accessibilityLabel={`Hill ahead in ${formatDistance(climb.distanceTo)}${climb.bestSec !== null ? `, your best ${formatClock(climb.bestSec)}` : ''}`}
            >
              <Icon name="mountain.2.fill" size={13} color={colors.warning} />
              <Text variant="footnote" weight="700" style={[numeric, { color: colors.warning }]}>
                HILL AHEAD · {formatDistance(climb.distanceTo)} · {Math.round(climb.climb.gain)} m
                {climb.bestSec !== null ? ` · BEST ${formatClock(climb.bestSec)}` : ''}
              </Text>
            </View>
          ) : r?.ghost && r.projectedFinishSec !== null ? (
            <Text variant="footnote" color="secondaryLabel" style={[numeric, { fontFamily: fonts.rounded }]}>
              Projected finish {formatClock(r.projectedFinishSec)} (estimate)
            </Text>
          ) : null}
        </View>

        <View style={styles.controls}>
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
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: space.xl, paddingTop: space.s, gap: space.m },
  title: { flexShrink: 1, gap: space.xs },
  hero: { flex: 1, justifyContent: 'center', paddingHorizontal: space.xl, minHeight: 200 },
  bar: { marginTop: space.xxl },
  clock: { fontFamily: fonts.rounded, fontSize: 92, lineHeight: 104, fontWeight: '600', textAlign: 'center' },
  recording: { textAlign: 'center', letterSpacing: 1.6 },
  grid: { paddingHorizontal: space.xl, gap: space.m },
  row: { flexDirection: 'row', gap: space.l },
  rule: { height: StyleSheet.hairlineWidth },
  notice: { minHeight: 36, alignItems: 'center', justifyContent: 'center', marginTop: space.m },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, paddingHorizontal: space.m, paddingVertical: space.xs + 2, borderRadius: 999 },
  controls: { paddingTop: space.m, paddingBottom: space.l },
});
