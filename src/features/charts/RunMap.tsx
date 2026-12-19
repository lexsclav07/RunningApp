import { Platform, StyleSheet, View } from 'react-native';

import { advantageSegments, type PrimaryComparison, type RoutePoint } from '@/core';
import { Text, radius, space, useTheme } from '@/ui';

import { RouteShape } from './Charts';

/** The line up to `d` metres and the rest of it; they share the point at `d`. */
function splitAt(points: RoutePoint[], d: number): [RoutePoint[], RoutePoint[]] {
  const i = points.findIndex((p) => p.d >= d);
  if (i === -1) return [points, []];
  if (i === 0) return [[], points];
  const [a, b] = [points[i - 1], points[i]];
  const t = (d - a.d) / (b.d - a.d);
  const at = { ...b, d, lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) };
  return [[...points.slice(0, i), at], [at, ...points.slice(i)]];
}

type AppleMapsApi = (typeof import('expo-maps'))['AppleMaps'];
let appleMapsApi: AppleMapsApi | null | undefined;

/** Apple Maps, loaded on first use: Expo Go has no ExpoMaps module, and loading it there throws. Null = unavailable. */
function appleMaps(): AppleMapsApi | null {
  if (appleMapsApi === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      appleMapsApi = (require('expo-maps') as typeof import('expo-maps')).AppleMaps;
    } catch {
      appleMapsApi = null;
    }
  }
  return appleMapsApi;
}

const coordinate = (p: { lat: number; lon: number }) => ({ latitude: p.lat, longitude: p.lon });

/** Rough zoom that fits a span of `deg` degrees into ~`pts` points of map width (web-mercator tiles of 256). */
const zoomFor = (deg: number, pts: number) => Math.log2((pts * 360) / (256 * Math.max(deg, 1e-5)));

/**
 * After-run map: the route on Apple Maps, coloured where the run was ahead (accent), behind (red) or
 * even (neutral) against `kind`. Past `ranTo` metres, where an unfinished run stopped, the line is thin
 * and faint. Map tiles need an internet connection; the line and markers are drawn regardless. Off iOS it
 * falls back to the offline route outline, as it does where Apple Maps isn't available (Expo Go).
 */
export function RunMap({
  points,
  series,
  kind,
  ranTo,
  height = 260,
}: {
  points: RoutePoint[];
  series: { d: number; advantage: number }[];
  kind: PrimaryComparison | null;
  ranTo?: number;
  height?: number;
}) {
  const { colors, dark } = useTheme();
  const AppleMaps = Platform.OS === 'ios' ? appleMaps() : null;
  if (!AppleMaps || points.length < 2) return <RouteShape points={points} height={height * 0.7} />;

  const step = Math.max(1, Math.floor(points.length / 400));
  const thinned = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const [ran, notRun] = ranTo === undefined ? [thinned, []] : splitAt(thinned, ranTo);
  const segments = advantageSegments(ran, kind ? series : []);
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
        ...(notRun.length > 0 ? [{ c: colors.tertiaryLabel, t: 'Not run' }] : []),
      ]
    : [];

  return (
    <View>
      <View style={[styles.map, { height }]} accessible accessibilityRole="image" accessibilityLabel="Map of the route, coloured where you were ahead or behind">
        <AppleMaps.View
          style={StyleSheet.absoluteFill}
          cameraPosition={{ coordinates: { latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2 }, zoom }}
          colorScheme={dark ? AppleMaps.MapColorScheme.DARK : AppleMaps.MapColorScheme.LIGHT}
          polylines={[
            ...(notRun.length > 0 ? [{ id: 'not-run', coordinates: notRun.map(coordinate), color: colors.tertiaryLabel, width: 3 }] : []),
            ...segments.map((s, i) => ({ id: `seg-${i}`, coordinates: s.coords.map(coordinate), color: colorOf[s.side], width: 5 })),
          ]}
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
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { borderRadius: radius.s, overflow: 'hidden', borderCurve: 'continuous' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.l, rowGap: space.xs, paddingTop: space.s, paddingHorizontal: space.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  swatch: { width: 14, height: 4, borderRadius: 2 },
});
