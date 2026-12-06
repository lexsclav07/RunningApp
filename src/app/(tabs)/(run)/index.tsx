import { router } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { formatClock, formatDelta, formatDistance, resolveTargetFinish, type ComparisonMode } from '@/core';
import { sampleRouteShape, startSimulatedRun } from '@/dev/sample-data';
import { setTarget } from '@/data';
import { ensureRunPermissions } from '@/features/run/permissions';
import { useWarmup } from '@/features/run/use-warmup';
import { runController } from '@/state/controller-instance';
import { useMutation, useRoute, useRoutes, useRunRecord, useRuns, useSettings } from '@/state/data-store';
import { OPPONENT_LABEL, opponentRunId, type Opponent } from '@/state/opponent';
import { setPendingStart } from '@/state/pending-start';
import type { StartRunOptions } from '@/state/run-controller';
import { resolveStartRequest, takeStartRequest, useStartRequest, type StartRequest } from '@/state/start-link';
import { selectRoute, useSelectedRouteId } from '@/state/selection';
import { useRun } from '@/state/use-run';
import { Button, ListRow, ListSection, Screen, SegmentedControl, Text, space } from '@/ui';
import { formatDay } from '@/ui/dates';

type Mode = 'route' | 'record';

const GPS_TEXT = { good: 'Ready', fair: 'Fair', poor: 'Weak', none: 'Searching…' } as const;

/** "The ghost runs your reference 30 s faster, …" in words for the Ghost section footer. */
function ghostFooter(fasterSec: number, negativeSplitPercent: number, opponent: Opponent): string {
  const by = formatDelta(Math.abs(fasterSec)).replace('+', '');
  const pacing = negativeSplitPercent > 0 ? `, starting slower and finishing faster (${negativeSplitPercent}% negative split)` : '';
  const whose = OPPONENT_LABEL[opponent].toLowerCase();
  return `The ghost runs your ${whose} ${by} ${fasterSec >= 0 ? 'faster' : 'slower'}${pacing}, keeping its pacing on the hills.`;
}

export default function RunSetup() {
  const run = useRun();
  const { data: routes } = useRoutes();
  const selectedId = useSelectedRouteId();
  const [mode, setMode] = useState<Mode>('route');
  const [starting, setStarting] = useState(false);
  const mutate = useMutation();
  const [settings] = useSettings();
  const [opponent, setOpponent] = useState<Opponent>('reference');

  // default to the most recently used route
  useEffect(() => {
    if (!routes) return;
    if (selectedId && routes.some((r) => r.id === selectedId)) return;
    selectRoute(routes[0]?.id ?? null);
  }, [routes, selectedId]);

  const hasRoutes = (routes?.length ?? 0) > 0;
  const effectiveMode: Mode = hasRoutes ? mode : 'record';
  const { data: route } = useRoute(effectiveMode === 'route' ? (selectedId ?? undefined) : undefined);
  const { data: routeRuns } = useRuns(route?.id);
  // the run to race: the reference, the best or the latest run (this run only; the saved reference stays)
  const finishedRuns = (routeRuns ?? []).filter((r) => r.routeId === route?.id && r.summary?.route?.completed).length;
  const racing: Opponent = finishedRuns >= 2 ? opponent : 'reference';
  const opponentId = route ? opponentRunId(route, routeRuns ?? [], racing) : undefined;
  const { data: reference } = useRunRecord(opponentId);
  const warmup = useWarmup(run.status === 'idle');

  const refFinish = reference?.finishSec ?? null;
  const targetSec = route?.target && refFinish !== null ? resolveTargetFinish(refFinish, route.target) : null;
  const compare: ComparisonMode = targetSec === null ? 'baseline' : (route?.comparisonMode ?? 'both');

  /** Starts a run as set up on screen, or `link`'s run (from a Shortcuts / Action button link). */
  async function start(simulated: boolean, link?: { opts: Omit<StartRunOptions, 'source'>; title: string }) {
    if (starting) return;
    setStarting(true);
    try {
      // the controller applies the route's target and comparison, against the chosen run
      const opts =
        link?.opts ??
        (effectiveMode === 'route' && route ? { mode: 'route' as const, routeId: route.id, opponent: racing } : { mode: 'record' as const });
      const title = link?.title ?? (effectiveMode === 'route' && route ? route.name : 'New Route');
      // permission prompts come before the countdown, never during it
      if (!simulated && !(await ensureRunPermissions())) return;
      const points = route && effectiveMode === 'route' ? route.geometry.points : sampleRouteShape();
      const begin = async () => {
        if (simulated) await startSimulatedRun(runController, points, opts);
        else await runController.startRun({ ...opts, source: 'gps' });
      };
      const countdownSec = settings?.countdownSec ?? 0;
      if (countdownSec > 0) {
        // the run screen counts down, then starts the run in place
        setPendingStart({ begin, countdownSec, title });
      } else {
        await begin();
      }
      router.push('/live');
    } catch (e) {
      Alert.alert('Could Not Start', e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }

  // a start link (Shortcuts, Action button): start that run once routes and settings are loaded
  const request = useStartRequest();
  const onStartLink = useEffectEvent(async (req: StartRequest, list: { id: string; name: string }[]) => {
    // an interrupted run comes first: the app reopens it at launch; later links show it
    if (await runController.recover()) {
      if (!req.initial) router.push('/live');
      return;
    }
    const target = resolveStartRequest(list, req, selectedId);
    if ('error' in target) {
      Alert.alert('Can’t Start Run', target.error);
      return;
    }
    if (target.mode === 'route') {
      selectRoute(target.routeId);
      setMode('route');
      await start(false, { opts: { mode: 'route', routeId: target.routeId }, title: target.title });
    } else {
      setMode('record');
      await start(false, { opts: { mode: 'record' }, title: target.title });
    }
  });
  useEffect(() => {
    if (!request || !routes || !settings) return;
    const req = takeStartRequest();
    // after this render, as a response to the link (an external event), not during the effect
    if (req) void Promise.resolve().then(() => onStartLink(req, routes));
  }, [request, routes, settings]);

  const setCompare = (m: ComparisonMode) => route && mutate((db) => setTarget(db, route.id, route.target, m));

  return (
    <Screen>
      {run.status === 'active' ? (
        <ListSection>
          <ListRow
            icon="figure.run"
            title="Run in Progress"
            subtitle={run.routeName ?? undefined}
            value={run.snapshot ? formatClock(run.snapshot.runSec) : undefined}
            numericValue
            onPress={() => router.push('/live')}
            accent
          />
        </ListSection>
      ) : null}

      {hasRoutes ? (
        <View style={styles.segment}>
          <SegmentedControl<Mode>
            accessibilityLabel="Run type"
            value={effectiveMode}
            onChange={setMode}
            options={[
              { value: 'route', label: 'Saved Route' },
              { value: 'record', label: 'New Route' },
            ]}
          />
        </View>
      ) : null}

      {effectiveMode === 'route' && route ? (
        <>
          <ListSection header="Route">
            <ListRow
              title={route.name}
              subtitle={`${formatDistance(route.geometry.length)}${route.elevationGain !== null ? ` · ↑ ${Math.round(route.elevationGain)} m` : ''}`}
              onPress={() => router.push('/select-route')}
              accessibilityHint="Choose another route"
            />
            <ListRow
              title={racing === 'reference' ? 'Reference' : OPPONENT_LABEL[racing]}
              value={reference && refFinish !== null ? `${formatClock(refFinish)} · ${formatDay(reference.startedAt)}` : '—'}
              numericValue
              onPress={() => (opponentId ? router.push(`/run/${opponentId}`) : router.push(`/routes/${route.id}`))}
              accessibilityHint="Shows the run you’ll race"
            />
          </ListSection>
          {finishedRuns >= 2 ? (
            <ListSection
              header="Race Against"
              footer={racing === 'reference' ? 'Your route’s reference run.' : `For this run only. The route’s reference stays as it is.`}
            >
              <View style={styles.segmentInset}>
                <SegmentedControl<Opponent>
                  accessibilityLabel="Race against"
                  value={racing}
                  onChange={setOpponent}
                  options={[
                    { value: 'reference', label: 'Reference' },
                    { value: 'best', label: 'Best Run' },
                    { value: 'latest', label: 'Last Run' },
                  ]}
                />
              </View>
            </ListSection>
          ) : null}
          <ListSection
            header="Ghost"
            footer={
              targetSec !== null && refFinish !== null
                ? ghostFooter(refFinish - targetSec, route.target?.negativeSplitPercent ?? 0, racing)
                : 'Set a target finish time to race a ghost of your reference run.'
            }
          >
            <ListRow
              title="Target"
              value={targetSec !== null ? formatClock(targetSec) : 'None'}
              numericValue
              onPress={() => router.push({ pathname: '/target', params: { routeId: route.id } })}
            />
          </ListSection>
          {targetSec !== null ? (
            <ListSection header="Compare Against">
              <View style={styles.segmentInset}>
                <SegmentedControl<ComparisonMode>
                  accessibilityLabel="Compare against"
                  value={compare}
                  onChange={setCompare}
                  options={[
                    { value: 'ghost', label: 'Ghost' },
                    { value: 'baseline', label: 'Reference' },
                    { value: 'both', label: 'Both' },
                  ]}
                />
              </View>
            </ListSection>
          ) : null}
        </>
      ) : null}

      {effectiveMode === 'record' ? (
        <ListSection
          header="New Route"
          footer="Run the route once. Ghost Pace records the path, the hills and your timing, so every later run is compared position by position."
        >
          <ListRow icon="point.topleft.down.to.point.bottomright.curvepath" title="Record as you run" subtitle="You'll name it when you finish" />
        </ListSection>
      ) : null}

      {run.status === 'idle' ? (
        <ListSection header="GPS">
          {warmup.permission === 'granted' ? (
            <ListRow
              icon="location.fill"
              title={GPS_TEXT[warmup.quality]}
              value={warmup.accuracy !== null ? `±${Math.round(warmup.accuracy)} m` : undefined}
              numericValue
            />
          ) : (
            <ListRow
              icon="location.slash"
              title="Location Access"
              subtitle="Needed to record runs"
              value={warmup.permission === 'denied' ? 'Off' : 'Not Set'}
              onPress={() => void ensureRunPermissions()}
            />
          )}
        </ListSection>
      ) : null}

      {run.status === 'idle' ? (
      <View style={styles.footer}>
        <Button
          size="large"
          title={effectiveMode === 'record' ? 'Start Recording' : 'Start Run'}
          icon={effectiveMode === 'record' ? 'record.circle' : 'play.fill'}
          onPress={() => start(false)}
          loading={starting}
          disabled={effectiveMode === 'route' && !route}
        />
        <Button
          variant="plain"
          title="Try a Simulated Run"
          onPress={() => start(true)}
          disabled={starting || (effectiveMode === 'route' && !route)}
          accessibilityHint="Runs with simulated GPS so you can preview the run screen"
        />
      </View>
      ) : null}

      {!hasRoutes && run.status === 'idle' ? (
        <Text variant="footnote" color="secondaryLabel" align="center" style={styles.hint}>
          Want to look around first? Load sample data in Settings.
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  segment: { marginHorizontal: space.l, marginBottom: space.xxl },
  segmentInset: { padding: space.s },
  footer: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.s, gap: space.xs },
  hint: { marginHorizontal: space.xxxl },
});
