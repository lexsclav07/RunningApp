import { router, useIsFocused } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { formatClock, formatDistance, formatFinish, targetFinishOrNull, type ComparisonMode, type GpsQuality } from '@/core';
import { anywhereShape, sampleRouteShape, startSimulatedRun } from '@/dev/sample-data';
import { isFriendRun, setTarget, type GhostItem } from '@/data';
import { AnywhereCard, RaceCard, RecordCard, ghostFooter } from '@/features/run/RaceCard';
import { alwaysAskedIn, ensureRunPermissions } from '@/features/run/permissions';
import { useWarmup } from '@/features/run/use-warmup';
import { runController } from '@/state/controller-instance';
import { useGhosts, useMutation, useRoute, useRoutes, useRunRecord, useRuns, useSettings } from '@/state/data-store';
import { queuedGhosts, useIncomingGhosts } from '@/state/incoming-ghost';
import { opponentRunId, type Opponent } from '@/state/opponent';
import { setPendingStart } from '@/state/pending-start';
import type { StartRunOptions } from '@/state/run-controller';
import { anywhereTitle, resolveStartRequest, takeStartRequest, useStartRequest, type StartRequest } from '@/state/start-link';
import {
  getSelection,
  selectAnywhereGhost,
  selectRoute,
  selectRouteGhost,
  setOpponent,
  setRunMode,
  useAnywhereGhostId,
  useOpponent,
  useRouteGhostId,
  useRunMode,
  useSelectedRouteId,
  type RunMode,
} from '@/state/selection';
import { useRun } from '@/state/use-run';
import { Button, Icon, ListRow, ListSection, Screen, SectionHeader, SegmentedControl, Text, space, useTheme } from '@/ui';

const GPS_TEXT: Record<GpsQuality, string> = { good: 'GPS ready', fair: 'GPS fair', poor: 'GPS weak', none: 'Searching for GPS…' };

/** "3 Dec": a ghost's day, as on the race card. */
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/**
 * How long a ghost file waits (ms) before the Run tab opens it. A file opened from Mail or AirDrop opens the
 * import screen itself, which takes it off the queue within a frame or two; this is for the files that
 * waited, during a run or behind the summary.
 */
const INCOMING_DELAY_MS = 400;

/** Race Against's value: one of your runs, or none of them while a friend's ghost is raced. */
type RaceChoice = Opponent | 'friend';

export default function RunSetup() {
  const run = useRun();
  const { data: routes, error: routesError, loading: routesLoading } = useRoutes();
  const { data: ghosts, error: ghostsError, loading: ghostsLoading } = useGhosts();
  const selectedId = useSelectedRouteId();
  const mode = useRunMode();
  const opponent = useOpponent();
  const routeGhostId = useRouteGhostId();
  const anywhereGhostId = useAnywhereGhostId();
  const [starting, setStarting] = useState(false);
  const mutate = useMutation();
  const [settings, saveSettings] = useSettings();

  // default to the most recently used route (once the list is fresh: a route just added may not be in it yet)
  useEffect(() => {
    if (!routes || routesLoading) return;
    if (selectedId && routes.some((r) => r.id === selectedId)) return;
    selectRoute(routes[0]?.id ?? null);
  }, [routes, routesLoading, selectedId]);

  // the ghosts that can be raced Anywhere (long enough), and the one chosen: by default the newest
  const anywhereGhosts = (ghosts ?? []).filter((g) => g.anywhere !== null);
  useEffect(() => {
    if (!ghosts || ghostsLoading) return;
    if (anywhereGhostId && ghosts.some((g) => g.ghostId === anywhereGhostId && g.anywhere)) return;
    const first = ghosts.find((g) => g.anywhere)?.ghostId ?? null;
    if (first !== anywhereGhostId) selectAnywhereGhost(first);
  }, [ghosts, ghostsLoading, anywhereGhostId]);

  const hasRoutes = (routes?.length ?? 0) > 0;
  // while the list loads there may be routes, so nothing is called the first one; if it can't be read, you can still record
  const loadingRoutes = !routes && !routesError;
  const canAnywhere = anywhereGhosts.length > 0;
  const loadingGhosts = !ghosts && !ghostsError;
  const routesOk = hasRoutes || loadingRoutes;
  const effectiveMode: RunMode =
    mode === 'anywhere' && (canAnywhere || loadingGhosts) ? 'anywhere' : mode !== 'record' && routesOk ? 'route' : 'record';
  const anywhereGhost = anywhereGhosts.find((g) => g.ghostId === anywhereGhostId) ?? anywhereGhosts[0] ?? null;

  const { data: route } = useRoute(effectiveMode === 'route' ? (selectedId ?? undefined) : undefined);
  const { data: routeRuns } = useRuns(route?.id);
  // the run to race: the reference, the best or the latest run (this run only; the saved reference stays)
  const finishedRuns = (routeRuns ?? []).filter((r) => r.routeId === route?.id && r.summary?.route?.completed).length;
  const racing: Opponent = finishedRuns >= 2 ? opponent : 'reference';
  // friends' ghosts on this route, and the one chosen there (while it's still on it)
  const routeGhosts = route ? (ghosts ?? []).filter((g) => g.placements.some((p) => p.routeId === route.id)) : [];
  const chosen = routeGhosts.find((g) => g.ghostId === routeGhostId) ?? null;
  const placementOf = (g: GhostItem) => g.placements.find((p) => p.routeId === route?.id) ?? null;
  const opponentId = chosen ? placementOf(chosen)?.runId : route ? opponentRunId(route, routeRuns ?? [], racing) : undefined;
  const { data: loaded } = useRunRecord(opponentId);
  // usually among the route's runs already, so the ghost's time doesn't blank out when you switch
  const reference = routeRuns?.find((r) => r.id === opponentId) ?? loaded;
  // as in the controller, a race is a friend race when the run raced is a friend's, whatever chose it: on a
  // route made from Sam's ghost, the reference is Sam until you've run it
  const friendGhost = chosen ?? (reference && isFriendRun(reference) ? (routeGhosts.find((g) => g.ghostId === reference.ghostId) ?? null) : null);
  const referenceIsFriend = !!route && routeGhosts.some((g) => g.placements.some((p) => p.runId === route.referenceRunId));
  const ownReferenceSec = routeRuns?.find((r) => r.id === route?.referenceRunId)?.finishSec ?? null;
  const warmup = useWarmup(run.status === 'idle');
  // iOS offers "Always" once; after that the explanation would point to a prompt that never comes
  const always = alwaysAskedIn(settings, saveSettings);
  const needsLocation = warmup.permission === 'denied' || warmup.permission === 'undetermined';

  const refFinish = friendGhost ? (placementOf(friendGhost)?.finishSec ?? reference?.finishSec ?? null) : (reference?.finishSec ?? null);
  // a target that gives no time against the raced run (a damaged backup) is no target, as in the controller;
  // you race a friend as they ran, without one
  const targetSec = !friendGhost && route?.target && refFinish !== null ? targetFinishOrNull(refFinish, route.target) : null;
  const compare: ComparisonMode = targetSec === null ? 'baseline' : (route?.comparisonMode ?? 'both');
  // Start comes with the card that says what it starts
  const ready = effectiveMode === 'record' || (effectiveMode === 'route' && !!route) || (effectiveMode === 'anywhere' && !!anywhereGhost);
  // as in the controller: comparing with the reference alone leaves the target out
  const raceTarget = targetSec !== null && compare !== 'baseline';

  /** What Start starts here: the route against your run or the chosen friend's ghost, Anywhere, or a recording. */
  const shown = (): { opts: Omit<StartRunOptions, 'source'>; title: string } => {
    if (effectiveMode === 'route' && route) {
      return {
        opts: chosen ? { mode: 'route', routeId: route.id, friendGhostId: chosen.ghostId } : { mode: 'route', routeId: route.id, opponent: racing },
        title: route.name,
      };
    }
    if (effectiveMode === 'anywhere' && anywhereGhost) {
      return { opts: { mode: 'distance', friendGhostId: anywhereGhost.ghostId }, title: anywhereTitle(anywhereGhost.friendName) };
    }
    return { opts: { mode: 'record' }, title: 'New Route' };
  };

  /** Starts a run as set up on screen, or `link`'s run (from a Shortcuts / Action button link). */
  async function start(simulated: boolean, link?: { opts: Omit<StartRunOptions, 'source'>; title: string }) {
    if (starting) return;
    setStarting(true);
    try {
      // the controller applies the route's target and comparison, against the chosen run
      const { opts, title } = link ?? shown();
      // permission prompts come before the countdown, never during it
      if (!simulated && !(await ensureRunPermissions(always))) return;
      // a simulated Anywhere run follows a loop a little longer than the race, so it can finish
      const points =
        route && effectiveMode === 'route'
          ? route.geometry.points
          : effectiveMode === 'anywhere' && anywhereGhost?.anywhere
            ? anywhereShape(anywhereGhost.anywhere.distance)
            : sampleRouteShape();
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

  // a ghost file that arrived during a run waited (the run screen stays): it opens once you're back here
  const incoming = useIncomingGhosts().length;
  const focused = useIsFocused();
  const idle = run.status === 'idle';
  useEffect(() => {
    if (!focused || !idle || incoming === 0) return;
    const wait = setTimeout(() => {
      if (queuedGhosts().length > 0) router.push('/import-ghost');
    }, INCOMING_DELAY_MS);
    return () => clearTimeout(wait);
  }, [focused, idle, incoming]);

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
  useEffect(() => {
    if (!request || !routes || !settings || !ghosts) return;
    const req = takeStartRequest();
    // after this render, as a response to the link (an external event), not during the effect
    if (req) void Promise.resolve().then(() => onStartLink(req, routes, ghosts));
  }, [request, routes, settings, ghosts]);

  const setCompare = (m: ComparisonMode) => route && mutate((db) => setTarget(db, route.id, route.target, m));
  // Saved Route needs a route; Anywhere, a friend's ghost long enough to race by distance
  const modes: { value: RunMode; label: string }[] = [
    ...(hasRoutes ? [{ value: 'route' as const, label: 'Saved Route' }] : []),
    { value: 'record', label: 'New Route' },
    ...(canAnywhere ? [{ value: 'anywhere' as const, label: 'Anywhere' }] : []),
  ];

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

      {modes.length >= 2 ? (
        <View style={styles.segment}>
          <SegmentedControl<RunMode> accessibilityLabel="Run type" value={effectiveMode} onChange={setRunMode} options={modes} />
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
          onRaced={() =>
            friendGhost
              ? router.push(`/ghost/${friendGhost.ghostId}`)
              : opponentId
                ? router.push(`/run/${opponentId}`)
                : router.push(`/routes/${route.id}`)
          }
          friend={friendGhost ? cardGhost(friendGhost) : null}
        />
      ) : null}

      {effectiveMode === 'anywhere' && anywhereGhost?.anywhere ? (
        <AnywhereCard
          ghost={{ ...cardGhost(anywhereGhost), ...anywhereGhost.anywhere }}
          onRaced={() => router.push(`/ghost/${anywhereGhost.ghostId}`)}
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
            <Choice<RaceChoice>
              header="Race Against"
              footer={!friendGhost && racing !== 'reference' ? 'For this run only. The route’s reference stays as it is.' : undefined}
              // a friend's ghost matches no segment, so none is selected
              value={friendGhost ? 'friend' : racing}
              onChange={(v) => v !== 'friend' && setOpponent(v)}
              options={[
                { value: 'reference', label: 'Reference' },
                { value: 'best', label: 'Best Run' },
                { value: 'latest', label: 'Last Run' },
              ]}
            />
          ) : null}
          {friendGhost ? null : (
            <>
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
          )}
          {routeGhosts.length > 0 ? (
            <ListSection header="Friends’ Ghosts" style={styles.section} footer="You race a friend’s run as they ran it, without a target. It never counts as your run.">
              {/* without Race Against, the way back to your own ghost */}
              {finishedRuns < 2 && !referenceIsFriend ? (
                <ListRow
                  title="Your Ghost"
                  subtitle="Reference"
                  value={ownReferenceSec !== null ? formatFinish(ownReferenceSec) : undefined}
                  numericValue
                  chevron={false}
                  accessory={friendGhost ? undefined : <Check />}
                  accessoryLabel={friendGhost ? undefined : 'selected'}
                  onPress={() => setOpponent('reference')}
                />
              ) : null}
              {routeGhosts.map((g) => (
                <ListRow
                  key={g.ghostId}
                  title={g.friendName}
                  subtitle={ghostDetail(g, [day.format(g.startedAt)])}
                  value={formatFinish(placementOf(g)?.finishSec ?? NaN)}
                  numericValue
                  chevron={false}
                  accessory={friendGhost?.ghostId === g.ghostId ? <Check /> : undefined}
                  accessoryLabel={friendGhost?.ghostId === g.ghostId ? 'selected' : undefined}
                  onPress={() => selectRouteGhost(g.ghostId)}
                />
              ))}
            </ListSection>
          ) : null}
        </>
      ) : null}

      {effectiveMode === 'anywhere' && anywhereGhost ? (
        <ListSection header="Friends’ Ghosts" style={styles.section}>
          {anywhereGhosts.map((g) => (
            <ListRow
              key={g.ghostId}
              title={g.friendName}
              subtitle={ghostDetail(g, [g.routeName, formatDistance(g.anywhere?.distance ?? g.distance), day.format(g.startedAt)])}
              value={formatFinish(g.anywhere?.finishSec ?? NaN)}
              numericValue
              chevron={false}
              accessory={g.ghostId === anywhereGhost.ghostId ? <Check /> : undefined}
              accessoryLabel={g.ghostId === anywhereGhost.ghostId ? 'selected' : undefined}
              onPress={() => selectAnywhereGhost(g.ghostId)}
            />
          ))}
        </ListSection>
      ) : null}

      {routes?.length === 0 && run.status === 'idle' ? (
        <Text variant="footnote" color="secondaryLabel" align="center" style={styles.hint}>
          {'Want to look around first?\nLoad sample data in Settings.'}
        </Text>
      ) : null}
    </Screen>
  );
}

/** A friend's ghost on the cards. */
const cardGhost = (g: GhostItem) => ({ ghostId: g.ghostId, name: g.friendName, startedAt: g.startedAt, simulated: g.simulated, isSample: g.isSample });

/** A ghost row's detail: "3 Dec", "Riverside Loop · 5.14 km · 3 Dec", with "Sample" or "Simulated" first. */
function ghostDetail(g: GhostItem, parts: (string | null)[]): string {
  return [g.isSample ? 'Sample' : g.simulated ? 'Simulated' : null, ...parts].filter(Boolean).join(' · ');
}

/** The chosen row's checkmark. */
function Check() {
  const { colors } = useTheme();
  return <Icon name="checkmark" size={15} weight="semibold" color={colors.accent} fallback="✓" />;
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
