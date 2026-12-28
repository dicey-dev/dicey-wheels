import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { colors, radii } from '@/theme/colors';
import type { RideSummary } from '@/types';

const WIDTH = 320;
const HEIGHT = 132;
const PAD = 18;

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
  const scale = Math.min(
    (WIDTH - PAD * 2) / Math.max((east - west) * cos, 1e-9),
    (HEIGHT - PAD * 2) / Math.max(north - south, 1e-9),
  );
  return route.map(([y, x]) => ({
    x: WIDTH / 2 + (x - midLng) * cos * scale,
    y: HEIGHT / 2 - (y - midLat) * scale,
  }));
}

export function RoutePreview({ route }: { route: RideSummary['routePreview'] }) {
  if (!route.length) {
    return (
      <View style={[styles.panel, styles.empty]}>
        <Text style={styles.caption}>No route recorded</Text>
      </View>
    );
  }
  const points = project(route);
  const line = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const start = points[0];
  const end = points[points.length - 1];
  return (
    <View style={styles.panel}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        {points.length > 1 && (
          <>
            <Polyline points={line} stroke={colors.accent} strokeOpacity={0.16} strokeWidth={9}
              strokeLinejoin="round" strokeLinecap="round" fill="none" />
            <Polyline points={line} stroke={colors.accent} strokeWidth={2.6}
              strokeLinejoin="round" strokeLinecap="round" fill="none" />
            <Circle cx={end.x} cy={end.y} r={5} fill={colors.text} stroke={colors.bg} strokeWidth={2} />
          </>
        )}
        <Circle cx={start.x} cy={start.y} r={5} fill={colors.green} stroke={colors.bg} strokeWidth={2} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: '100%', aspectRatio: WIDTH / HEIGHT, borderRadius: radii.md, overflow: 'hidden',
    backgroundColor: colors.bg,
  },
  empty: { aspectRatio: undefined, height: 56, alignItems: 'center', justifyContent: 'center' },
  caption: { fontSize: 13, color: colors.textMuted },
});
