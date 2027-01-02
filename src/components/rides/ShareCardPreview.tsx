import { memo, type ReactNode, useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Pattern, Rect, Stop } from 'react-native-svg';
import { arcPath } from '@/components/gauges/dialMath';
import { type StaticRoutePoint, StaticRouteMap } from '@/components/map/StaticRouteMap';
import type { ShareCardSpec, ShareCardStat } from '@/export/shareCard';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';

/**
 * Live preview of the exported card. Measured in the same layout units as the native renderer
 * (1080 x 1920 story, 1200 x 675 wide) and scaled down, so what the rider sees is what they get. That
 * includes the map: without a CARTO key the renderer draws contours instead of streets, and so does this.
 */

const INK = '#07080A';
const META = '#C3CAD4';
const LABEL = '#A3ADBB';
/** Average width of a Barlow capital, as a fraction of the type size. */
const CAP_WIDTH = 0.6;

function titleLines(title: string, width: number, maxSize: number, minSize: number): { lines: string[]; size: number } {
  const fit = (text: string) => width / Math.max(1, text.length * CAP_WIDTH);
  const words = title.toUpperCase().split(/\s+/).filter(Boolean);
  const whole = words.join(' ');
  const single = Math.min(maxSize, fit(whole));
  if (single >= minSize || words.length < 2) return { lines: [whole], size: Math.max(minSize * 0.72, single) };
  let best = [whole, ''];
  let longest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const reach = Math.max(pair[0].length, pair[1].length);
    if (reach < longest) {
      longest = reach;
      best = pair;
    }
  }
  return { lines: best, size: Math.max(minSize * 0.72, Math.min(maxSize * 0.86, ...best.map(fit))) };
}

interface StatLayout {
  value: number;
  columns: number;
  height: number;
}

function statLayout(spec: ShareCardSpec, value: number, columns: number): StatLayout {
  const rows = Math.ceil(Math.min(4, spec.stats.length) / columns);
  return { value, columns, height: rows * value * 1.72 + (spec.secondaryPills.length ? value * 1.025 : 0) };
}

function Scrim({ id, width, height, stops, horizontal = false }: {
  id: string;
  width: number;
  height: number;
  stops: Array<[alpha: number, at: number]>;
  horizontal?: boolean;
}) {
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2={horizontal ? '1' : '0'} y2={horizontal ? '0' : '1'}>
          {stops.map(([alpha, at]) => <Stop key={at} offset={at} stopColor={INK} stopOpacity={alpha} />)}
        </LinearGradient>
      </Defs>
      <Rect width={width} height={height} fill={`url(#${id})`} />
    </Svg>
  );
}

const Card = memo(function Card({ spec, width }: { spec: ShareCardSpec; width: number }) {
  const wide = spec.format === 'wide_16_9';
  const W = wide ? 1200 : 1080;
  const H = wide ? 675 : 1920;
  const k = width / W;
  const u = (n: number) => n * k;
  const sticker = spec.style === 'transparent';
  const photo = spec.style === 'photo' && !!spec.backgroundPhotoUri;
  const points = useMemo<StaticRoutePoint[]>(
    () => spec.routePoints.flatMap(({ lat, lon, color, segment, highlight }) =>
      lat === undefined || lon === undefined ? [] : [{ lat, lon, color, segment, highlight }]),
    [spec.routePoints]
  );
  const meta = [spec.dateLabel, spec.bikeLabel].filter(Boolean).join('  ·  ');
  const bars = spec.profileBars ?? [];

  const at = (left: number, top: number, w?: number, h?: number) =>
    ({ position: 'absolute', left: u(left), top: u(top), width: w && u(w), height: h && u(h) }) as const;
  const type = (size: number, family: string = fonts.medium, color = '#FFFFFF') =>
    ({ fontSize: u(size), fontFamily: family, color, includeFontPadding: false, fontVariant: ['tabular-nums' as const] });
  const shadow = sticker ? { textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } } : null;

  const brand = (x: number, y: number, scale: number) => (
    <View style={[at(x - 24 * scale, y - 24 * scale), { flexDirection: 'row', alignItems: 'center', gap: u(16 * scale) }]}>
      <Svg width={u(48 * scale)} height={u(48 * scale)} viewBox="0 0 48 48">
        <Path d={arcPath(24, 21, 140, 400)} stroke="#FFFFFF" strokeOpacity={0.38} strokeWidth={5.4} strokeLinecap="round" fill="none" />
        <Path d={arcPath(24, 21, 140, 295)} stroke={colors.accent} strokeWidth={5.4} strokeLinecap="round" fill="none" />
        <Line x1={24} y1={24} x2={34} y2={10.4} stroke="#FFFFFF" strokeWidth={4.6} strokeLinecap="round" />
        <Circle cx={24} cy={24} r={4.6} fill="#FFFFFF" />
      </Svg>
      <Text allowFontScaling={false} style={[type(31 * scale, fonts.semibold), { letterSpacing: u(5.3 * scale) }, shadow]}>
        {spec.brandLabel}
      </Text>
    </View>
  );
  const badge = (right: number, top: number, size: number) => spec.isSimulated ? (
    <View style={[styles.badge, {
      right: width - u(right), top: u(top), paddingHorizontal: u(size * 0.75), paddingVertical: u(size * 0.35), borderRadius: u(size),
    }]}>
      <Text allowFontScaling={false} style={[type(size, fonts.semibold, META), { letterSpacing: u(size * 0.1) }]}>SAMPLE</Text>
    </View>
  ) : null;
  const title = ({ lines, size }: ReturnType<typeof titleLines>) => lines.filter(Boolean).map((line) => (
    <Text key={line} allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit
      style={[type(size, fonts.semibold), { lineHeight: u(size * 0.94), letterSpacing: u(size * -0.02) }, shadow]}>{line}</Text>
  ));
  const profile = (barHeight: number, labelSize: number) => bars.length ? (
    <View>
      {spec.profileLabel ? (
        <Text allowFontScaling={false} style={[type(labelSize, fonts.medium, sticker ? '#E2E8F0' : LABEL),
          { height: u(labelSize * 1.5), letterSpacing: u(labelSize * 0.08) }, shadow]}>{spec.profileLabel}</Text>
      ) : null}
      <View style={{ height: u(barHeight), flexDirection: 'row', alignItems: 'flex-end' }}>
        {bars.map(({ norm, color }, i) => (
          <View key={i} style={{ flex: 1 }}>
            <View style={{ width: '56%', height: u(barHeight * (0.1 + 0.9 * norm)), borderRadius: u(4), backgroundColor: color }} />
          </View>
        ))}
      </View>
    </View>
  ) : null;
  const stats = ({ value, columns }: StatLayout) => (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {spec.stats.slice(0, 4).map((stat) => (
          <View key={stat.key} style={{ width: `${100 / columns}%`, height: u(value * 1.72), paddingRight: u(value * 0.28) }}>
            <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit
              style={[type(value, fonts.semibold, stat.accentColor), { height: u(value * 1.1), lineHeight: u(value * 1.05) }, shadow]}>
              {stat.value}
              {stat.unit ? <Text style={type(value * 0.46, fonts.medium, META)}> {stat.unit}</Text> : null}
            </Text>
            <Text allowFontScaling={false} numberOfLines={1}
              style={[type(value * 0.34, fonts.medium, sticker ? '#E2E8F0' : LABEL), { letterSpacing: u(value * 0.017) }, shadow]}>
              {stat.label}
            </Text>
          </View>
        ))}
      </View>
      {spec.secondaryPills.length > 0 && (
        <View style={[styles.extras, {
          gap: u(value * 0.5), paddingTop: u(value * 0.2), borderTopWidth: sticker ? 0 : StyleSheet.hairlineWidth,
        }]}>
          {spec.secondaryPills.map((stat: ShareCardStat) => (
            <Text key={stat.key} allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.extra, shadow]}>
              <Text style={type(value * 0.33, fonts.medium, LABEL)}>{stat.label}  </Text>
              <Text style={type(value * 0.46, fonts.semibold, stat.accentColor)}>{stat.value} {stat.unit}</Text>
            </Text>
          ))}
        </View>
      )}
    </View>
  );
  /** Map with the route framed in `area`, both in layout units relative to the map itself. */
  const map = (w: number, h: number, pad: { top: number; right: number; bottom: number; left: number }, stroke: number, compact = false) =>
    points.length > 1 ? (
      <StaticRouteMap points={points} width={u(w)} height={u(h)} stroke={u(stroke)} bare={sticker} compact={compact}
        insets={{ top: u(pad.top), right: u(pad.right), bottom: u(pad.bottom), left: u(pad.left) }} />
    ) : (
      <View style={[styles.noRoute, { width: u(w), height: u(h), paddingBottom: u(pad.bottom), paddingTop: u(pad.top) }]}>
        {!sticker && <Text allowFontScaling={false} style={[type(30, fonts.medium, LABEL), { letterSpacing: u(4) }]}>TELEMETRY RIDE</Text>}
      </View>
    );

  let content: ReactNode;
  if (wide && photo) {
    const card = { left: 700, top: 48, w: 452, h: 579 };
    const size = statLayout(spec, 44, 2);
    const mapH = points.length > 1 ? card.h - size.height - 42 : 0;
    const top = card.top + card.h - size.height - 20 - (mapH ? mapH + 22 : 28);
    const heading = titleLines(spec.title, 596, 76, 58);
    content = (
      <>
        <View style={at(0, 0)}><Scrim id="top" width={width} height={u(H * 0.45)} stops={[[0.6, 0], [0, 1]]} /></View>
        <View style={at(0, H * 0.34)}><Scrim id="low" width={width} height={u(H * 0.66)} stops={[[0, 0], [0.55, 0.45], [0.9, 1]]} /></View>
        {brand(74, 74, 0.82)}
        {badge(620, 54, 18)}
        <View style={[styles.glass, at(card.left, top, card.w, card.top + card.h - top), { borderRadius: u(36) }]}>
          {mapH > 0 && map(card.w, mapH, { top: 42, right: 42, bottom: 42, left: 42 }, 7)}
          <View style={{ padding: u(32), paddingTop: u(22) }}>{stats(size)}</View>
        </View>
        <View style={[styles.low, { left: u(56), width: u(596), bottom: u(52) }]}>
          <Text allowFontScaling={false} numberOfLines={1} style={[type(25, fonts.medium, '#D3D9E1'), { marginBottom: u(10) }]}>{meta}</Text>
          {title(heading)}
          <View style={{ height: u(16) }} />
          {profile(46, 16)}
        </View>
      </>
    );
  } else if (wide) {
    const size = statLayout(spec, 50, 2);
    content = (
      <>
        <View style={at(0, 0)}>{map(W, H, { top: 90, right: 80, bottom: 90, left: 560 }, 8)}</View>
        {!sticker && (
          <View style={at(0, 0)}>
            <Scrim id="side" width={u(W * 0.62)} height={u(H)} horizontal stops={[[0.95, 0], [0.88, 0.5], [0.45, 0.76], [0, 1]]} />
          </View>
        )}
        {brand(74, 74, 0.82)}
        {badge(1144, 54, 18)}
        <View style={[styles.low, { left: u(56), width: u(430), bottom: u(40) }]}>
          <Text allowFontScaling={false} numberOfLines={1} style={[type(23, fonts.medium, META), { marginBottom: u(8) }, shadow]}>{meta}</Text>
          {title(titleLines(spec.title, 490, 76, 60))}
          <View style={{ height: u(20) }} />
          {profile(42, 15)}
          <View style={{ height: u(22) }} />
          {stats(size)}
        </View>
      </>
    );
  } else if (photo) {
    const size = statLayout(spec, spec.stats.length > 3 ? 62 : 76, Math.max(1, Math.min(4, spec.stats.length)));
    const mapH = points.length > 1 ? 430 : 0;
    const cardH = mapH + 168 + (bars.length ? 142 : 0) + size.height + 32;
    content = (
      <>
        <View style={at(0, 0)}><Scrim id="top" width={width} height={u(H * 0.5)} stops={[[0.72, 0], [0.12, 0.6], [0, 1]]} /></View>
        <View style={at(0, H * 0.36)}><Scrim id="low" width={width} height={u(H * 0.64)} stops={[[0, 0], [0.74, 0.62], [0.94, 1]]} /></View>
        {brand(96, 272, 1.12)}
        {badge(1008, 248, 24)}
        <View style={[styles.glass, at(66, H - 268 - cardH, W - 132, cardH), { borderRadius: u(54) }]}>
          {mapH > 0 && map(W - 132, mapH, { top: 54, right: 54, bottom: 54, left: 54 }, 9)}
          <View style={{ paddingHorizontal: u(44), paddingTop: u(26) }}>
            <Text allowFontScaling={false} numberOfLines={1} style={[type(68, fonts.semibold), { lineHeight: u(76) }]}>
              {spec.title.toUpperCase()}
            </Text>
            <Text allowFontScaling={false} numberOfLines={1} style={[type(34, fonts.regular, META), { marginBottom: u(20) }]}>{meta}</Text>
            {profile(64, 22)}
            <View style={{ height: u(36) }} />
            {stats(size)}
          </View>
        </View>
      </>
    );
  } else {
    const size = statLayout(spec, spec.stats.length > 3 ? 66 : 82, Math.max(1, Math.min(4, spec.stats.length)));
    const plateH = 68 + (bars.length ? 148 : 0) + size.height;
    const plateTop = H - 268 - plateH;
    const heading = titleLines(spec.title, 936, 132, 104);
    const titleTop = plateTop - 40 - heading.lines.filter(Boolean).length * heading.size * 0.94 - 62;
    const mapH = plateTop + 150;
    content = (
      <>
        <View style={at(0, 0)}>{map(W, mapH, { top: 350, right: 150, bottom: mapH - titleTop + 70, left: 150 }, 12)}</View>
        {!sticker && (
          <>
            <View style={at(0, 0)}><Scrim id="top" width={width} height={u(300)} stops={[[0.8, 0], [0, 1]]} /></View>
            <View style={at(0, titleTop - 190)}>
              <Scrim id="low" width={width} height={u(mapH - titleTop + 190) + 1}
                stops={[[0, 0], [0.8, 0.42], [0.94, 0.72], [1, 1]]} />
            </View>
          </>
        )}
        {brand(96, 272, 1.12)}
        {badge(1008, 248, 24)}
        <View style={at(72, titleTop, 936)}>
          <Text allowFontScaling={false} numberOfLines={1} style={[type(36, fonts.medium, META), { height: u(62) }, shadow]}>{meta}</Text>
          {title(heading)}
        </View>
        <View style={[at(72, plateTop, 936, plateH), !sticker && styles.glass,
          { borderRadius: u(44), paddingHorizontal: u(sticker ? 0 : 36), paddingTop: u(36) }]}>
          {profile(72, 23)}
          {bars.length > 0 && <View style={{ height: u(148 - 72 - 34.5) }} />}
          {stats(size)}
        </View>
      </>
    );
  }

  return (
    <View style={{ width, height: u(H), backgroundColor: INK }}>
      {photo && <Image source={{ uri: spec.backgroundPhotoUri! }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
      {sticker && (
        <Svg width={width} height={u(H)} style={StyleSheet.absoluteFill}>
          <Defs>
            <Pattern id="check" width={16} height={16} patternUnits="userSpaceOnUse">
              <Rect width={16} height={16} fill="#1B2028" />
              <Rect width={8} height={8} fill="#252B35" />
              <Rect x={8} y={8} width={8} height={8} fill="#252B35" />
            </Pattern>
          </Defs>
          <Rect width={width} height={u(H)} fill="url(#check)" />
        </Svg>
      )}
      {content}
    </View>
  );
});

export const ShareCardPreview = memo(function ShareCardPreview({ spec, maxWidth, maxHeight }: {
  spec: ShareCardSpec;
  maxWidth: number;
  maxHeight: number;
}) {
  const width = Math.floor(Math.min(maxWidth, maxHeight * (spec.width / spec.height)));
  if (width <= 0) return null;
  return (
    <View style={styles.frame} accessible accessibilityRole="image" accessibilityLabel={`Share card preview. ${spec.caption}`}>
      <Card spec={spec} width={width} />
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { borderRadius: 14, borderWidth: 1, borderColor: colors.edge, overflow: 'hidden' },
  glass: {
    backgroundColor: 'rgba(10, 13, 18, 0.86)', borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.2)', overflow: 'hidden',
  },
  low: { position: 'absolute' },
  badge: {
    position: 'absolute', backgroundColor: 'rgba(10, 13, 18, 0.84)', borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  extras: { flexDirection: 'row', alignItems: 'baseline', borderTopColor: 'rgba(255, 255, 255, 0.16)' },
  extra: { flexShrink: 1 },
  noRoute: { alignItems: 'center', justifyContent: 'center' },
});
