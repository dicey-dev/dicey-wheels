import React, { memo, useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import { DARK_TILES, fitStaticMap, type LatLon, type MapInsets } from './staticMap';

export interface StaticRoutePoint extends LatLon {
  color?: string;
  segment?: number;
  highlight?: boolean;
}

/** Five-point star around a centre, for highlight pins. */
export function starPath(cx: number, cy: number, radius: number): string {
  let path = '';
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? radius : radius * 0.43;
    path += `${i === 0 ? 'M' : 'L'}${(cx + Math.cos(angle) * r).toFixed(2)} ${(cy + Math.sin(angle) * r).toFixed(2)}`;
  }
  return `${path}Z`;
}

/** Contours drawn under the tiles: what shows until they load, and whenever there is no network. */
export const Topography = memo(function Topography({ width, height }: { width: number; height: number }) {
  const lines = useMemo(() => {
    const unit = Math.max(width, height) * 0.055;
    const hills = [[0.2, 0.28, 1], [0.8, 0.6, 1.25], [0.45, 1.02, 0.9]];
    return hills.flatMap(([hx, hy, k]) => Array.from({ length: 7 }, (_, index) => {
      const ring = index + 1;
      let path = '';
      for (let step = 0; step < 36; step++) {
        const a = (step / 36) * Math.PI * 2;
        const r = ring * unit * k * (1 + 0.16 * Math.sin(a * 3 + hx * 9) + 0.09 * Math.cos(a * 5 + ring * 0.5));
        path += `${step === 0 ? 'M' : 'L'}${(hx * width + Math.cos(a) * r * 1.25).toFixed(1)} ${(hy * height + Math.sin(a) * r).toFixed(1)}`;
      }
      return `${path}Z`;
    }));
  }, [width, height]);
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Rect width={width} height={height} fill="#0A0C0F" />
      {lines.map((line, index) => (
        <Path key={index} d={line} stroke="#A5ACB8" strokeOpacity={0.09} strokeWidth={0.9} fill="none" />
      ))}
      <Path d={`M${-width * 0.1} ${height * 0.82}C${width * 0.25} ${height * 0.7} ${width * 0.4} ${height * 0.95} ${width * 0.7} ${height * 0.72}S${width * 0.95} ${height * 0.3} ${width * 1.1} ${height * 0.25}M${width * 0.3} ${-height * 0.1}C${width * 0.36} ${height * 0.3} ${width * 0.28} ${height * 0.5} ${width * 0.44} ${height * 1.1}`}
        stroke="#23282E" strokeWidth={Math.max(1.5, width * 0.012)} strokeLinecap="round" fill="none" />
    </Svg>
  );
});

export interface StaticRouteMapProps {
  points: StaticRoutePoint[];
  width: number;
  height: number;
  insets?: Partial<MapInsets>;
  /** Line width of the route. */
  stroke?: number;
  /** Small previews leave out pins and attribution; the screen they sit on credits the map. */
  compact?: boolean;
  /** Fades the bottom into the card below. */
  fade?: string;
  /** Draws the route alone, for stickers. */
  bare?: boolean;
  /** Contours instead of streets. */
  terrainOnly?: boolean;
}

/**
 * A still of the real road map with the ride drawn on it. Plain image tiles, cached by the system,
 * so a list of these costs far less than a list of live maps.
 */
export const StaticRouteMap = memo(function StaticRouteMap({
  points, width, height, insets, stroke = 3.4, compact = false, fade, bare = false, terrainOnly = false,
}: StaticRouteMapProps) {
  const pad = compact ? 9 : 26;
  const top = insets?.top ?? pad;
  const right = insets?.right ?? pad;
  const bottom = insets?.bottom ?? pad;
  const left = insets?.left ?? pad;
  const view = useMemo(
    () => fitStaticMap(points, width, height, { top, right, bottom, left }),
    [points, width, height, top, right, bottom, left]
  );
  const route = useMemo(() => {
    if (!view) return null;
    const at = points.map((point) => ({ ...point, ...view.project(point) }));
    const breaks = (i: number) => i === 0 || at[i].segment !== at[i - 1].segment;
    return {
      at,
      path: at.map((p, i) => `${breaks(i) ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(''),
      colored: at.some((p) => p.color !== at[0].color),
      breaks,
    };
  }, [view, points]);

  const streets = !bare && !terrainOnly && view !== null;
  const start = route?.at[0];
  const end = route?.at[route.at.length - 1];
  const base = start?.color ?? colors.accent;
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      {!bare && <Topography width={width} height={height} />}
      {streets && (
        <View style={[StyleSheet.absoluteFill, DARK_TILES.light && styles.darken]}>
          {view.tiles.map((tile) => (
            <Image key={tile.key} source={{ uri: tile.url, headers: TILE_HEADERS }} fadeDuration={150}
              style={{ position: 'absolute', left: tile.left, top: tile.top, width: tile.size + 0.5, height: tile.size + 0.5 }} />
          ))}
        </View>
      )}
      {streets && DARK_TILES.light && <View style={[StyleSheet.absoluteFill, styles.dim]} />}
      {route && start && end && (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          {route.at.length > 1 && (
            <>
              {/* One stroke, so the glow never beads where coloured steps meet. */}
              <Path d={route.path} stroke={route.at[route.at.length >> 1].color ?? base} strokeOpacity={0.17}
                strokeWidth={stroke * 3.4} strokeLinejoin="round" strokeLinecap="round" fill="none" />
              <Path d={route.path} stroke="#060709" strokeOpacity={0.9} strokeWidth={stroke * 1.9} strokeLinejoin="round"
                strokeLinecap="round" fill="none" />
              {route.colored ? route.at.map((p, i) => route.breaks(i) ? null : (
                <Line key={i} x1={route.at[i - 1].x} y1={route.at[i - 1].y} x2={p.x} y2={p.y} stroke={p.color}
                  strokeWidth={stroke} strokeLinecap="round" />
              )) : (
                <Path d={route.path} stroke={base} strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round"
                  fill="none" />
              )}
            </>
          )}
          <Circle cx={start.x} cy={start.y} r={stroke * 1.15} fill="#0A0C0F" stroke={colors.accent} strokeWidth={stroke * 0.55} />
          <Circle cx={end.x} cy={end.y} r={stroke * 1.15} fill="#FFFFFF" stroke="#0A0C0F" strokeWidth={stroke * 0.5} />
          {!compact && route.at.map((p, i) => p.highlight ? (
            <G key={`star-${i}`}>
              <Circle cx={p.x} cy={p.y} r={stroke * 2.1} fill="#0A0C0F" stroke={colors.goldBright} strokeOpacity={0.65}
                strokeWidth={1} />
              <Path d={starPath(p.x, p.y, stroke * 1.35)} fill={colors.goldBright} />
            </G>
          ) : null)}
        </Svg>
      )}
      {fade && (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0.62" stopColor={fade} stopOpacity="0" />
              <Stop offset="1" stopColor={fade} stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect width={width} height={height} fill="url(#fade)" />
        </Svg>
      )}
      {streets && !compact && <Text style={styles.credit} allowFontScaling={false}>{DARK_TILES.attribution}</Text>}
    </View>
  );
});

/** OpenStreetMap asks every app to say who it is. */
const TILE_HEADERS = { 'User-Agent': 'DiceyWheels/0.4.0' };

const styles = StyleSheet.create({
  // Android applies a filter list back to front. These three give the same result in any order; brightness
  // would not, so the dimming is a plain layer on top.
  darken: { filter: 'invert(96%) hue-rotate(180deg) saturate(40%)' },
  dim: { backgroundColor: 'rgba(4, 6, 10, 0.34)' },
  credit: {
    position: 'absolute', top: 6, right: 9, color: 'rgba(165, 172, 184, 0.6)', fontFamily: fonts.regular, fontSize: 8.5,
  },
});
