import { router } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { formatClock, formatFinish, targetFinishOrNull, type ComparisonMode, type GpsQuality } from '@/core';
import { sampleRouteShape, startSimulatedRun } from '@/dev/sample-data';
import { setTarget, type GhostItem } from '@/data';
import { RaceCard, RecordCard, ghostFooter } from '@/features/run/RaceCard';
import { alwaysAskedIn, ensureRunPermissions } from '@/features/run/permissions';
import { useWarmup } from '@/features/run/use-warmup';
import { runController } from '@/state/controller-instance';
import { useGhosts, useMutation, useRoute, useRoutes, useRunRecord, useRuns, useSettings } from '@/state/data-store';
import { opponentRunId, type Opponent } from '@/state/opponent';
import { setPendingStart } from '@/state/pending-start';
import type { StartRunOptions } from '@/state/run-controller';
import { resolveStartRequest, takeStartRequest, useStartRequest, type StartRequest } from '@/state/start-link';
import { getSelection, selectRoute, setRunMode, useRunMode, useSelectedRouteId, type RunMode } from '@/state/selection';
import { useRun } from '@/state/use-run';
import { Button, Icon, ListRow, ListSection, Screen, SectionHeader, SegmentedControl, Text, space, useTheme } from '@/ui';

const GPS_TEXT: Record<GpsQuality, string> = { good: 'GPS ready', fair: 'GPS fair', poor: 'GPS weak', none: 'Searching for GPS…' };

export default function RunSetup() {
  const run = useRun();
  const { data: routes, error: routesError } = useRoutes();
  const selectedId = useSelectedRouteId();
  const mode = useRunMode();
  const [starting, setStarting] = useState(false);
  const mutate = useMutation();
  const [settings, saveSettings] = useSettings();
  const [opponent, setOpponent] = useState<Opponent>('reference');

  // default to the most recently used route
  useEffect(() => {
    if (!routes) return;
    if (selectedId && routes.some((r) => r.id === selectedId)) return;
    selectRoute(routes[0]?.id ?? null);
  }, [routes, selectedId]);

  const hasRoutes = (routes?.length ?? 0) > 0;
  // while the list loads there may be routes, so nothing is called the first one; if it can't be read, you can still record
  const loadingRoutes = !routes && !routesError;
  const effectiveMode: RunMode = hasRoutes || loadingRoutes ? mode : 'record';
  const { data: route } = useRoute(effectiveMode === 'route' ? (selectedId ?? undefined) : undefined);
  const { data: routeRuns } = useRuns(route?.id);
  // the run to race: the reference, the best or the latest run (this run only; the saved reference stays)
  const finishedRuns = (routeRuns ?? []).filter((r) => r.routeId === route?.id && r.summary?.route?.completed).length;
  const racing: Opponent = finishedRuns >= 2 ? opponent : 'reference';
  const opponentId = route ? opponentRunId(route, routeRuns ?? [], racing) : undefined;
  const { data: loaded } = useRunRecord(opponentId);
  // usually among the route's runs already, so the ghost's time doesn't blank out when you switch
  const reference = routeRuns?.find((r) => r.id === opponentId) ?? loaded;
  const warmup = useWarmup(run.status === 'idle');
  // iOS offers "Always" once; after that the explanation would point to a prompt that never comes
  const always = alwaysAskedIn(settings, saveSettings);
  const needsLocation = warmup.permission === 'denied' || warmup.permission === 'undetermined';

  const refFinish = reference?.finishSec ?? null;
  // a target that gives no time against the raced run (a damaged backup) is no target, as in the controller
  const targetSec = route?.target && refFinish !== null ? targetFinishOrNull(refFinish, route.target) : null;
  const compare: ComparisonMode = targetSec === null ? 'baseline' : (route?.comparisonMode ?? 'both');
  // Start comes with the card that says what it starts
  const ready = effectiveMode === 'record' || !!route;
  // as in the controller: comparing with the reference alone leaves the target out
  const raceTarget = targetSec !== null && compare !== 'baseline';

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
      if (!simulated && !(await ensureRunPermissions(always))) return;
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
  const onStartLink = useEffectEvent(async (req: StartRequest, list: { id: string; name: string }[], ghostList: GhostItem[]) => {
    // an interrupted run comes first: the app reopens it at launch; later links show it
    if (await runController.recover()) {
      if (!req.initial) router.push('/live');
      return;
    }
    // what the Run tab shows: a friend's ghost on its route, or Anywhere against the chosen ghost
    const target = resolveStartRequest(list, req, selectedId, { ...getSelection(), ghosts: ghostList });
    if ('error' in target) {
      Alert.alert('Can’t Start Run', target.error);
      return;
    }
    if (target.mode === 'route') {
      selectRoute(target.routeId);
      setRunMode('route');
      await start(false, { opts: { mode: 'route', routeId: target.routeId, friendGhostId: target.friendGhostId }, title: target.title });
    } else if (target.mode === 'distance') {
      setRunMode('anywhere');
      await start(false, { opts: { mode: 'distance', friendGhostId: target.friendGhostId }, title: target.title });
    } else {
      setRunMode('record');
      await start(false, { opts: { mode: 'record' }, title: target.title });
    }
  });
  const { data: ghosts } = useGhosts();
  useEffect(() => {
    if (!request || !routes || !settings || !ghosts) return;
    const req = takeStartRequest();
    // after this render, as a response to the link (an external event), not during the effect
    if (req) void Promise.resolve().then(() => onStartLink(req, routes, ghosts));
  }, [request, routes, settings, ghosts]);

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
          <SegmentedControl<RunMode>
            accessibilityLabel="Run type"
            value={effectiveMode}
            onChange={setRunMode}
            options={[
              { value: 'route', label: 'Saved Route' },
              { value: 'record', label: 'New Route' },
            ]}
          />
        </View>
      ) : null}

      {effectiveMode === 'route' && route ? (
        <RaceCard
          route={route}
          ghostSec={raceTarget ? targetSec : refFinish}
          hasTarget={raceTarget}
          opponent={racing}
          raced={reference ?? null}
          runs={routeRuns?.filter((r) => r.routeId === route.id)}
          onRoute={() => router.push('/select-route')}
          onRaced={() => (opponentId ? router.push(`/run/${opponentId}`) : router.push(`/routes/${route.id}`))}
        />
      ) : null}

      {effectiveMode === 'record' ? <RecordCard first={routes?.length === 0} /> : null}

      {run.status === 'idle' && needsLocation ? (
        <ListSection header="GPS" style={styles.section}>
          <ListRow
            icon="location.slash"
            title="Location Access"
            subtitle="Needed to record runs"
            value={warmup.permission === 'denied' ? 'Off' : 'Not Set'}
            onPress={() => void ensureRunPermissions(always).then(warmup.refresh)}
          />
        </ListSection>
      ) : null}

      {run.status === 'idle' && ready ? (
        <View style={styles.footer}>
          {needsLocation ? null : <GpsStatus quality={warmup.quality} accuracy={warmup.accuracy} />}
          <Button
            size="large"
            title={effectiveMode === 'record' ? 'Start Recording' : 'Start Run'}
            icon={effectiveMode === 'record' ? 'record.circle' : 'play.fill'}
            onPress={() => start(false)}
            loading={starting}
          />
          <Button
            variant="plain"
            title="Try a Simulated Run"
            onPress={() => start(true)}
            disabled={starting}
            accessibilityHint="Runs with simulated GPS so you can preview the run screen"
          />
        </View>
      ) : null}

      {effectiveMode === 'route' && route ? (
        <>
          {finishedRuns >= 2 ? (
            <Choice<Opponent>
              header="Race Against"
              footer={racing === 'reference' ? undefined : 'For this run only. The route’s reference stays as it is.'}
              value={racing}
              onChange={setOpponent}
              options={[
                { value: 'reference', label: 'Reference' },
                { value: 'best', label: 'Best Run' },
                { value: 'latest', label: 'Last Run' },
              ]}
            />
          ) : null}
          <ListSection
            style={styles.section}
            footer={
              refFinish !== null
                ? ghostFooter({ refSec: refFinish, targetSec, negativeSplitPercent: route.target?.negativeSplitPercent ?? 0, opponent: racing, raceTarget })
                : undefined
            }
          >
            <ListRow
              title="Ghost Target"
              value={targetSec !== null ? formatFinish(targetSec) : 'None'}
              numericValue
              // the sheet shows the target made from the run you race, as the run will
              onPress={() => router.push({ pathname: '/target', params: { routeId: route.id, runId: opponentId, opponent: racing } })}
            />
          </ListSection>
          {targetSec !== null ? (
            <Choice<ComparisonMode>
              header="Compare Against"
              value={compare}
              onChange={setCompare}
              options={[
                { value: 'ghost', label: 'Ghost' },
                { value: 'baseline', label: 'Reference' },
                { value: 'both', label: 'Both' },
              ]}
            />
          ) : null}
        </>
      ) : null}

      {routes?.length === 0 && run.status === 'idle' ? (
        <Text variant="footnote" color="secondaryLabel" align="center" style={styles.hint}>
          {'Want to look around first?\nLoad sample data in Settings.'}
        </Text>
      ) : null}
    </Screen>
  );
}

/** A titled segmented control, lined up with the grouped lists. */
function Choice<T extends string>({ header, footer, ...control }: { header: string; footer?: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <View style={styles.choice}>
      <SectionHeader title={header} inset={false} />
      <SegmentedControl<T> accessibilityLabel={header} {...control} />
      {footer ? (
        <Text variant="footnote" color="secondaryLabel" style={styles.choiceFooter}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

/** "GPS ready · ±4 m", above the Start button. */
function GpsStatus({ quality, accuracy }: { quality: GpsQuality; accuracy: number | null }) {
  const { colors } = useTheme();
  return (
    <View style={styles.gps} accessible>
      <Icon name="location.fill" size={12} color={quality === 'good' ? colors.accent : colors.secondaryLabel} />
      <Text variant="footnote" color="secondaryLabel" numeric>
        {`${GPS_TEXT[quality]}${accuracy === null ? '' : ` · ±${Math.round(accuracy)} m`}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  segment: { marginHorizontal: space.l, marginBottom: space.xl },
  section: { marginBottom: space.xl },
  choice: { marginHorizontal: space.l, marginBottom: space.xl },
  choiceFooter: { marginHorizontal: space.l, marginTop: space.xs + 2 },
  gps: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs + 2, marginBottom: space.s },
  footer: { paddingHorizontal: space.l, marginBottom: space.xl, gap: space.xs },
  hint: { marginHorizontal: space.xxxl },
});
