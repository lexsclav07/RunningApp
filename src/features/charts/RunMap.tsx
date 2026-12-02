import { AppleMaps } from 'expo-maps';
import { Platform, StyleSheet, View } from 'react-native';

import { advantageSegments, type PrimaryComparison, type RoutePoint } from '@/core';
import { Text, radius, space, useTheme } from '@/ui';

import { RouteShape } from './Charts';

/** Rough zoom that fits a span of `deg` degrees into ~`pts` points of map width (web-mercator tiles of 256). */
const zoomFor = (deg: number, pts: number) => Math.log2((pts * 360) / (256 * Math.max(deg, 1e-5)));

/**
 * After-run map: the route on Apple Maps, coloured where the run was ahead (accent), behind (orange) or
 * even (neutral) against `kind`. Map tiles need an internet connection; the coloured line and markers
 * are drawn regardless. Off iOS it falls back to the offline route outline.
 */
export function RunMap({
  points,
  series,
  kind,
  height = 260,
}: {
  points: RoutePoint[];
  series: { d: number; advantage: number }[];
  kind: PrimaryComparison | null;
  height?: number;
}) {
  const { colors, dark } = useTheme();
  if (Platform.OS !== 'ios' || points.length < 2) return <RouteShape points={points} height={height * 0.7} />;

  const step = Math.max(1, Math.floor(points.length / 400));
  const thinned = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const segments = advantageSegments(thinned, kind ? series : []);
  const colorOf = { ahead: colors.ahead, behind: colors.behind, even: kind ? colors.secondaryLabel : colors.accent } as const;

  const lats = thinned.map((p) => p.lat);
  const lons = thinned.map((p) => p.lon);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const lonSpanScaled = (maxLon - minLon) * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const zoom = Math.min(zoomFor(lonSpanScaled, 300), zoomFor(maxLat - minLat, height - 40)) - 0.3;
  const start = points[0];
  const end = points[points.length - 1];
  const loop = Math.abs(start.lat - end.lat) + Math.abs(start.lon - end.lon) < 0.0005;

  const legend = kind
    ? [
        { c: colors.ahead, t: 'Ahead' },
        { c: colors.behind, t: 'Behind' },
        { c: colors.secondaryLabel, t: 'Even' },
      ]
    : [];

  return (
    <View>
      <View style={[styles.map, { height }]} accessible accessibilityRole="image" accessibilityLabel="Map of the route, coloured where you were ahead or behind">
        <AppleMaps.View
          style={StyleSheet.absoluteFill}
          cameraPosition={{ coordinates: { latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2 }, zoom }}
          colorScheme={dark ? AppleMaps.MapColorScheme.DARK : AppleMaps.MapColorScheme.LIGHT}
          polylines={segments.map((s, i) => ({
            id: `seg-${i}`,
            coordinates: s.coords.map((p) => ({ latitude: p.lat, longitude: p.lon })),
            color: colorOf[s.side],
            width: 5,
          }))}
          markers={[
            { id: 'start', coordinates: { latitude: start.lat, longitude: start.lon }, systemImage: loop ? 'flag.checkered' : 'figure.run', title: loop ? 'Start / Finish' : 'Start', tintColor: colors.accent },
            ...(loop ? [] : [{ id: 'finish', coordinates: { latitude: end.lat, longitude: end.lon }, systemImage: 'flag.checkered', title: 'Finish', tintColor: colors.label }]),
          ]}
          uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: true }}
          properties={{ isMyLocationEnabled: false, isTrafficEnabled: false }}
        />
      </View>
      {legend.length > 0 ? (
        <View style={styles.legend}>
          {legend.map((l) => (
            <View key={l.t} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: l.c }]} />
              <Text variant="caption" color="secondaryLabel">
                {l.t}
              </Text>
            </View>
          ))}
          <Text variant="caption" color="tertiaryLabel">
            vs {kind === 'ghost' ? 'ghost' : 'reference'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { borderRadius: radius.s, overflow: 'hidden', borderCurve: 'continuous' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: space.l, paddingTop: space.s, paddingHorizontal: space.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  swatch: { width: 14, height: 4, borderRadius: 2 },
});
