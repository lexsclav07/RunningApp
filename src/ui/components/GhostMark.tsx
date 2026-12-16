import { View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

import { useTheme } from '../use-theme';

/** Below this size (pt) the shape is too small to read, so the mark is the app icon's ghost: a dashed ring. */
const MIN_SHAPE = 16;

/**
 * A ghost running to the right, in a 24 × 24 box: the hem trails behind and the eyes look ahead. The outline
 * is exactly 17 dashes long and starts in a gap, so a dash falls on every corner of the hem.
 */
const SHAPE =
  'M21.25 13.37C21.07 15.45 20.83 17.31 21.1 19.5C19.7 22.46 16.5 22.46 15.2 18.8C13.8 22.02 10.4 22.02 8.9 19.2' +
  'C7.4 22.3 4.3 22.3 2.1 20.3C4.8 17.7 5.6 14.6 5.95 10.6C6.4 5.26 9.31 2.3 13.8 2.3C18.5 2.3 21.4 5.6 21.4 10.3' +
  'C21.4 11.4 21.33 12.41 21.25 13.37Z';
const DASH = [2.46, 1.64];

/** The app's ghost: translucent body and dashed outline, as on the icon. Decoration, so VoiceOver skips it. */
export function GhostMark({ size = 24, color }: { size?: number; color?: string }) {
  const { colors } = useTheme();
  const c = color ?? colors.label;
  return (
    <View
      style={{ width: size, height: size }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {size < MIN_SHAPE ? (
          // eight dashes around the ring
          <Circle testID="ghost-ring" cx={12} cy={12} r={9.6} fill={c} fillOpacity={0.22} stroke={c} strokeOpacity={0.85} strokeWidth={2.4} strokeDasharray={[4.52, 3.02]} />
        ) : (
          <>
            <Path testID="ghost-shape" d={SHAPE} fill={c} fillOpacity={0.22} />
            <Path d={SHAPE} fill="none" stroke={c} strokeOpacity={0.85} strokeWidth={1.6} strokeLinejoin="round" strokeDasharray={DASH} strokeDashoffset={-DASH[1] / 2} />
            <Ellipse cx={12.8} cy={10.4} rx={1.25} ry={1.85} fill={c} />
            <Ellipse cx={17.2} cy={10.4} rx={1.25} ry={1.85} fill={c} />
          </>
        )}
      </Svg>
    </View>
  );
}
