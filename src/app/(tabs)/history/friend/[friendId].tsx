import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, Platform, View } from 'react-native';

import { SENDER_MAX, cleanName, formatDistance, formatFinish, possessive, raceResult } from '@/core';
import { renameFriend, type RunRecord } from '@/data';
import { RaceMark, resultText, useRaceMarkSize } from '@/features/runs/RaceMark';
import { facts } from '@/features/runs/facts';
import { friendRecordFor, recordText } from '@/features/runs/race';
import { useFriends, useGhosts, useMutation, useRoutes, useRuns } from '@/state/data-store';
import { EmptyState, GhostMark, ListRow, ListSection, Screen, Tile, TileGrid } from '@/ui';
import { formatDay, formatShortDay, formatTime } from '@/ui/dates';

/**
 * One friend, from History: your record against their ghosts, their ghosts (each opens its page), your races
 * against them on routes and anywhere (every race anywhere is against a friend), and their name. Simulated
 * races are listed with their result but don't count. A friend who has gone keeps your races against them,
 * under the name they were run against.
 */
export default function FriendPage() {
  const { friendId } = useLocalSearchParams<{ friendId: string }>();
  const { data: friends } = useFriends();
  const { data: ghosts } = useGhosts();
  const { data: runs } = useRuns();
  const { data: routes } = useRoutes();
  const mutate = useMutation();
  const mark = useRaceMarkSize();
  if (!friends || !ghosts || !runs || !routes) return <Screen>{null}</Screen>;

  const friend = friends.find((f) => f.id === friendId) ?? null;
  const theirs = ghosts.filter((g) => g.friendId === friendId);
  // newest first, as listed
  const races = runs.filter((r) => r.config?.friend?.friendId === friendId);
  const name = friend?.name ?? races[0]?.config.friend?.name ?? null;
  if (name === null || (!friend && races.length === 0)) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Friend', headerLargeTitleEnabled: false }} />
        <EmptyState title="Friend Not Found" message="This friend’s ghosts and your races against them are no longer here." />
      </Screen>
    );
  }
  const record = friendRecordFor(runs, friendId);
  const results = races.map(raceResult);
  const routeName = new Map(routes.map((r) => [r.id, r.name]));
  const raceTitle = (r: RunRecord) =>
    r.mode === 'distance' ? `Anywhere · ${formatDistance(r.config.friend?.distance ?? 0)}` : ((r.routeId !== null ? routeName.get(r.routeId) : undefined) ?? 'Route');

  const rename = () => {
    if (!friend || Platform.OS !== 'ios') return;
    Alert.prompt(
      'Rename Friend',
      undefined,
      (text) => {
        const clean = cleanName(text, SENDER_MAX);
        if (clean) void mutate((d) => renameFriend(d, friend.id, clean));
      },
      'plain-text',
      friend.name,
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: name, headerLargeTitleEnabled: false }} />
      {record ? (
        <TileGrid>
          <Tile label={`vs ${name}`} value={recordText(record)} detail="wins–losses" hero={<GhostMark size={56} />} />
        </TileGrid>
      ) : null}

      {theirs.length > 0 ? (
        <ListSection header={`${possessive(name)} Ghosts`}>
          {theirs.map((g) => (
            <ListRow
              key={g.ghostId}
              title={g.routeName ?? formatDistance(g.distance)}
              subtitle={facts(formatShortDay(g.startedAt), g.simulated && !g.isSample ? 'Simulated' : null, g.isSample ? 'Sample' : null)}
              value={formatFinish(g.timeSec)}
              numericValue
              onPress={() => router.push(`/ghost/${g.ghostId}`)}
            />
          ))}
        </ListSection>
      ) : null}

      {races.length > 0 ? (
        <ListSection header="Your Races" footer="Races with a simulated run, or against a simulated ghost, show their result but don’t count.">
          {races.map((r, i) => (
            <ListRow
              key={r.id}
              title={raceTitle(r)}
              // the day and the time apart, so that a narrow row breaks between them
              subtitle={facts(
                formatDay(r.startedAt),
                formatTime(r.startedAt),
                r.isSample ? 'Sample' : r.source === 'simulated' ? 'Simulated' : null,
                r.config.friend?.simulated ? 'Simulated ghost' : null,
              )}
              value={r.finishSec !== null ? formatFinish(r.finishSec) : 'DNF'}
              numericValue
              accessory={
                <View style={{ width: mark.width }}>
                  <RaceMark run={r} friend={name} />
                </View>
              }
              accessoryLabel={results[i] ? resultText(results[i], name) : undefined}
              onPress={() => router.push(`/run/${r.id}`)}
            />
          ))}
        </ListSection>
      ) : null}

      {friend ? (
        <ListSection header="Friend">
          <ListRow title="Name" value={friend.name} onPress={Platform.OS === 'ios' ? rename : undefined} />
        </ListSection>
      ) : null}
    </Screen>
  );
}
