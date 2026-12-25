import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatDistance, formatFinish, formatMargin, gapScale, gapTrail, possessive, type RaceResult } from '@/core';
import type { RouteRecord, RunRecord } from '@/data';
import { GapPlot, gapSummary, miniScale } from '@/features/charts/GapPlot';
import { friendLastRaceText, lastRace, lastRaceText, raceSeries } from '@/features/runs/race';
import { OPPONENT_LABEL, type Opponent } from '@/state/opponent';
import { Badge, GhostMark, HIT, Icon, Text, fonts, numeric, radius, space, useTheme } from '@/ui';

const GRAPH_H = 64;

/** "3 Nov": the Racing row has no room for the weekday. */
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** The raced run inside a sentence: "your reference run". */
const OPPONENT_PHRASE: Record<Opponent, string> = { reference: 'your reference run', best: 'your best run', latest: 'your last run' };

/** A friend's ghost as the Run tab's cards show it. */
export interface CardGhost {
  ghostId: string;
  /** The friend's current name. */
  name: string;
  /** When the friend ran it. */
  startedAt: number;
  simulated: boolean;
  isSample: boolean;
}

export interface RaceCardProps {
  route: Pick<RouteRecord, 'name' | 'elevationGain' | 'geometry'>;
  /** Your ghost's finish time (s): the target, or the raced run's own time. Null while it loads. */
  ghostSec: number | null;
  /** The ghost runs to a target time. */
  hasTarget: boolean;
  opponent: Opponent;
  /** The run being raced; null while it loads. */
  raced: RunRecord | null;
  /** The route's runs; undefined while they load. */
  runs: readonly RunRecord[] | undefined;
  /** Chooses another route. */
  onRoute: () => void;
  /** Opens the run being raced (a friend's: their ghost's page). */
  onRaced: () => void;
  /** The friend's ghost raced on the route (chosen, or the route's reference is theirs); `ghostSec` is their time on it. */
  friend?: CardGhost | null;
}

/**
 * "Race your ghost": the route, your ghost's time, how the last race went, and the run being raced. With a
 * friend's ghost: their time on the route, your last race against that ghost, and the ghost.
 */
export function RaceCard({ route, ghostSec, hasTarget, opponent, raced, runs, onRoute, onRaced, friend }: RaceCardProps) {
  const { colors } = useTheme();
  const distance = formatDistance(route.geometry.length);
  const gain = route.elevationGain === null ? null : Math.round(route.elevationGain);
  const time = formatFinish(ghostSec ?? NaN);
  const what = hasTarget ? 'target' : OPPONENT_PHRASE[opponent];
  const racedTime = raced && raced.finishSec !== null ? formatFinish(raced.finishSec) : null;
  const racedDay = raced ? day.format(raced.startedAt) : null;

  return (
    <Card>
      <CardRow
        onPress={onRoute}
        label={[route.name, distance, gain === null ? null : `${gain} m climb`].filter(Boolean).join(', ')}
        hint="Choose another route"
      >
        <Text variant="headline">{route.name}</Text>
        <Text variant="subheadline" color="secondaryLabel">
          {`${distance}${gain === null ? '' : ` · ↑ ${gain} m`}`}
        </Text>
      </CardRow>

      {friend ? (
        <>
          <FriendHero ghost={friend} time={time} />
          <LastRace runs={runs} xMax={route.geometry.length} friend={friend} />
          <View style={[styles.separator, { backgroundColor: colors.separator }]} />
          <FriendRacingRow ghost={friend} time={time} onPress={onRaced} />
        </>
      ) : (
        <>
          <View style={styles.hero} accessible accessibilityLabel={`Your ghost: ${time}, ${what}`}>
            <View style={styles.heroRow}>
              <Text style={[styles.time, numeric]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>
                {time}
              </Text>
              <GhostMark size={56} />
            </View>
            <Text variant="subheadline" color="secondaryLabel">
              {`Ghost · ${what}`}
            </Text>
          </View>

          <LastRace runs={runs} xMax={route.geometry.length} />

          <View style={[styles.separator, { backgroundColor: colors.separator }]} />
          <CardRow
            onPress={onRaced}
            label={['Racing your ' + OPPONENT_LABEL[opponent].toLowerCase(), racedTime, racedDay].filter(Boolean).join(', ')}
            hint="Shows the run you’ll race"
          >
            <Text variant="body">Racing</Text>
            <Text variant="subheadline" color="secondaryLabel" numeric>
              {racedTime ? `${OPPONENT_LABEL[opponent]} ${racedTime} · ${racedDay}` : OPPONENT_LABEL[opponent]}
            </Text>
          </CardRow>
        </>
      )}
    </Card>
  );
}

/** The Anywhere race against a friend's ghost: its distance, the friend's time for it, and how it works. */
export function AnywhereCard({
  ghost,
  onRaced,
}: {
  /** The ghost raced, with the Anywhere race's distance (m) and the friend's time for it (s). */
  ghost: Omit<CardGhost, 'ghostId'> & { distance: number; finishSec: number };
  /** Opens the friend's ghost. */
  onRaced: () => void;
}) {
  const { colors } = useTheme();
  const time = formatFinish(ghost.finishSec);
  const distance = formatDistance(ghost.distance);
  return (
    <Card>
      <View style={styles.row} accessible accessibilityLabel={`Anywhere, ${distance}, any streets`}>
        <View style={styles.rowText}>
          <Text variant="headline">Anywhere</Text>
          <Text variant="subheadline" color="secondaryLabel">
            {`${distance} · any streets`}
          </Text>
        </View>
      </View>
      <FriendHero ghost={ghost} time={time} />
      <Text variant="footnote" color="secondaryLabel" style={styles.how}>
        {`Run anywhere. You race ${possessive(ghost.name)} time at each distance, and the race ends at ${distance}.`}
      </Text>
      <View style={[styles.separator, { backgroundColor: colors.separator }]} />
      <FriendRacingRow ghost={ghost} time={time} onPress={onRaced} />
    </Card>
  );
}

/** A friend's ghost's badge: "Sample" before "Simulated", as on runs. */
const ghostBadge = (g: Pick<CardGhost, 'simulated' | 'isSample'>) => (g.isSample ? 'Sample' : g.simulated ? 'Simulated' : null);

/** "23:58 👻" over "Sam’s ghost · 3 Dec". */
function FriendHero({ ghost, time }: { ghost: Omit<CardGhost, 'ghostId'>; time: string }) {
  const when = day.format(ghost.startedAt);
  const badge = ghostBadge(ghost);
  return (
    <View style={styles.hero} accessible accessibilityLabel={`${possessive(ghost.name)} ghost: ${time}, ${when}${badge ? `, ${badge.toLowerCase()}` : ''}`}>
      <View style={styles.heroRow}>
        <Text style={[styles.time, numeric]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>
          {time}
        </Text>
        <GhostMark size={56} />
      </View>
      <View style={styles.result}>
        <Text variant="subheadline" color="secondaryLabel" style={styles.shrink}>
          {`${possessive(ghost.name)} ghost · ${when}`}
        </Text>
        {badge ? <Badge label={badge} /> : null}
      </View>
    </View>
  );
}

/** "Racing   Sam · 23:58 · 3 Dec ›", which opens the ghost. */
function FriendRacingRow({ ghost, time, onPress }: { ghost: Omit<CardGhost, 'ghostId'>; time: string; onPress: () => void }) {
  const when = day.format(ghost.startedAt);
  return (
    <CardRow onPress={onPress} label={`Racing ${possessive(ghost.name)} ghost, ${time}, ${when}`} hint={`Shows ${possessive(ghost.name)} ghost`}>
      <Text variant="body">Racing</Text>
      <Text variant="subheadline" color="secondaryLabel" numeric style={styles.shrink}>
        {`${ghost.name} · ${time} · ${when}`}
      </Text>
    </CardRow>
  );
}

/** The graph in words, for a finished race against `who` ("your ghost", "Sam"). */
function lastRaceSummary(extremes: { maxAhead: number; maxBehind: number }, who: string): string {
  const level = Math.round(extremes.maxAhead) === 0 && Math.round(extremes.maxBehind) === 0;
  return `The gap to ${who} in your last race. ${level ? 'Level all the way.' : gapSummary({ ...extremes, current: null })}`;
}

/** The gap over the newest race on the route against your own ghost, or against `friend`'s ghost, and who won it. */
function LastRace({ runs, xMax, friend }: { runs: readonly RunRecord[] | undefined; xMax: number; friend?: CardGhost }) {
  // keeps the space, so the card doesn't jump when the runs arrive
  if (!runs) return <View style={styles.loading} />;
  const last = lastRace(runs, friend?.ghostId ?? null);
  if (!last) {
    return (
      <Text variant="footnote" color="secondaryLabel" style={styles.noRace}>
        {friend ? `No races against ${friend.name} yet.` : 'No races yet: your first run against it starts here.'}
      </Text>
    );
  }
  const { run, result } = last;
  const points = raceSeries(run);
  const { maxAhead, maxBehind } = gapTrail(points);
  const scale = gapScale({ maxAhead, maxBehind });
  // a race spent all ahead or all behind leaves half the graph empty: that side closes up
  const unused = (gap: number) => Math.max(0, (GRAPH_H / 2) * (1 - gap / miniScale(scale, { maxAhead, maxBehind })) - space.s);
  const badge = run.isSample ? 'Sample' : run.source === 'simulated' ? 'Simulated' : null;
  const text = friend ? friendLastRaceText(result, friend.name) : lastRaceText(result);
  return (
    <View style={styles.last}>
      {points.length >= 2 ? (
        <View style={{ marginTop: -unused(maxAhead), marginBottom: -unused(maxBehind) }}>
          <GapPlot
            // a new race draws itself in
            key={run.id}
            variant="mini"
            drawIn
            height={GRAPH_H}
            points={points}
            scale={scale}
            xMax={xMax}
            accessibilityLabel={lastRaceSummary({ maxAhead, maxBehind }, friend?.name ?? 'your ghost')}
          />
        </View>
      ) : null}
      <View style={styles.result} accessible accessibilityLabel={`${text}${badge ? `, ${badge.toLowerCase()}` : ''}`}>
        <ResultText result={result} text={text} />
        {badge ? <Badge label={badge} /> : null}
      </View>
    </View>
  );
}

/** "Last race: you won by 0:14", with the outcome in the colour of its side. */
function ResultText({ result, text }: { result: RaceResult; text: string }) {
  const at = text.indexOf(': ') + 2;
  return (
    <Text variant="footnote" color="secondaryLabel">
      {text.slice(0, at)}
      <Text variant="footnote" weight="600" color={result.outcome === 'won' ? 'aheadText' : result.outcome === 'lost' ? 'behindText' : 'label'}>
        {text.slice(at)}
      </Text>
    </Text>
  );
}

/** Takes the race card's place while you record a route. */
export function RecordCard({ first }: { first: boolean }) {
  return (
    <Card>
      <View style={styles.record} accessible accessibilityRole="text">
        <GhostMark size={64} />
        <Text variant="title2" align="center" style={styles.recordTitle}>
          {first ? 'Record your first route' : 'Record a new route'}
        </Text>
        <Text variant="subheadline" color="secondaryLabel" align="center">
          {`Run ${first ? 'any route' : 'it'} once. That run becomes your ghost, and every run after races it.`}
        </Text>
      </View>
    </Card>
  );
}

/** What your ghost does with the target, for the footer under it. `raceTarget`: Compare Against uses the target. */
export function ghostFooter({
  refSec,
  targetSec,
  negativeSplitPercent,
  opponent,
  raceTarget,
}: {
  refSec: number;
  targetSec: number | null;
  negativeSplitPercent: number;
  opponent: Opponent;
  raceTarget: boolean;
}): string {
  const ghost = `Your ghost is ${OPPONENT_PHRASE[opponent]}`;
  if (targetSec === null) return `${ghost} as you ran it. Set a target to make it faster.`;
  if (!raceTarget) return 'Compare Against is set to Reference, so your ghost runs without this target.';
  const faster = refSec - targetSec;
  const by = Math.round(Math.abs(faster)) === 0 ? '' : `, ${formatMargin(faster)} ${faster > 0 ? 'faster' : 'slower'}`;
  const pacing = negativeSplitPercent > 0 ? `, starting slower and finishing faster (${negativeSplitPercent}% negative split)` : '';
  return `${ghost}${by}${pacing}.`;
}

function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={[styles.card, { backgroundColor: colors.surface }]}>{children}</View>;
}

/** A tappable line of the card: a name and its detail, side by side or, when that's too wide, stacked. */
function CardRow({ onPress, label, hint, children }: { onPress: () => void; label: string; hint: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.fill }]}
    >
      <View style={styles.rowText}>{children}</View>
      <Icon name="chevron.right" size={13} weight="semibold" color={colors.tertiaryLabel} fallback="›" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: space.l, marginBottom: space.xl, borderRadius: radius.m, overflow: 'hidden', borderCurve: 'continuous' },
  row: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s + 2 },
  rowText: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: space.m, rowGap: space.xxs },
  hero: { paddingHorizontal: space.l },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: space.l },
  time: { flex: 1, fontFamily: fonts.rounded, fontSize: 56, lineHeight: 60, fontWeight: '700', marginLeft: -space.xxs },
  last: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.m, gap: space.s },
  // between the graph's height for a race on both sides of the ghost line and for one on a single side
  loading: { height: GRAPH_H + 38 },
  result: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.s, rowGap: space.xs },
  noRace: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.l },
  how: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.l },
  shrink: { flexShrink: 1 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: space.l },
  record: { alignItems: 'center', paddingHorizontal: space.xxl, paddingVertical: space.xxxl, gap: space.s },
  recordTitle: { marginTop: space.s },
});
