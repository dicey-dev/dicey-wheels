import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Polyline } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, spacing } from '@/theme/colors';
import type { RideSummary } from '@/types';

// Local equirectangular projection, north up. Keep one scale for both axes.
function project(route: RideSummary['routePreview']) {
  const lat = route.map(([y]) => y);
  const lng = route.map(([, x]) => x);
  const north = Math.max(...lat);
  const south = Math.min(...lat);
  const west = Math.min(...lng);
  const east = Math.max(...lng);
  const midLat = (north + south) / 2;
  const midLng = (west + east) / 2;
  const cos = Math.cos(midLat * Math.PI / 180);
  const scale = 114 / Math.max(north - south, (east - west) * cos, 1e-9);
  return route.map(([y, x]) => ({
    x: 72 + (x - midLng) * cos * scale,
    y: 72 - (y - midLat) * scale,
  }));
}

export function RoutePreview({ route }: { route: RideSummary['routePreview'] }) {
  if (!route.length) {
    return (
      <View style={styles.inset}>
        <Ionicons name="location-outline" size={24} color={colors.textMuted} />
        <Text style={styles.caption}>No GPS track</Text>
      </View>
    );
  }
  const points = project(route);
  const start = points[0];
  const end = points[points.length - 1];
  return (
    <View style={styles.inset}>
      <Svg width="100%" height="100%" viewBox="0 0 144 144">
        <Path d="M24 0v144M48 0v144M72 0v144M96 0v144M120 0v144M0 24h144M0 48h144M0 72h144M0 96h144M0 120h144"
          stroke={colors.borderSubtle} strokeWidth={0.7} />
        {points.length > 1 && (
          <Polyline points={points.map(p => `${p.x},${p.y}`).join(' ')}
            stroke={colors.accent} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" fill="none" />
        )}
        <Circle cx={start.x} cy={start.y} r={7} fill={colors.green} stroke={colors.bg} strokeWidth={2} />
        {points.length > 1 && (
          <Circle cx={end.x} cy={end.y} r={4.5} fill={colors.accentBright} stroke={colors.bg} strokeWidth={1.5} />
        )}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  inset: {
    width: '44%', maxWidth: 190, aspectRatio: 1, borderRadius: radii.md, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, gap: spacing.xs,
  },
  caption: { fontSize: 12, color: colors.textSecondary, textAlign: 'center' },
});
