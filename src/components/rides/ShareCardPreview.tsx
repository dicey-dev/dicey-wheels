import React, { memo, useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { ShareCardSpec, ShareRoutePoint } from '@/export/shareCard';
import { colors, radii } from '@/theme/colors';
import { numeral } from '@/theme/typography';

interface Props {
  spec: ShareCardSpec;
  maxHeight: number;
  maxWidth: number;
}

function buildSvgPaths(points: ShareRoutePoint[], boxSize: number, pad: number) {
  const usable = boxSize - pad * 2;
  const coords = points.map((p) => ({
    ...p,
    sx: pad + p.x * usable,
    sy: pad + p.y * usable,
  }));

  let fullPath = '';
  for (let i = 0; i < coords.length; i++) {
    const cmd = i === 0 || coords[i].segment !== coords[i - 1].segment ? 'M' : 'L';
    fullPath += `${cmd}${coords[i].sx.toFixed(1)} ${coords[i].sy.toFixed(1)} `;
  }

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number; color: string }> = [];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    if (a.segment !== b.segment) continue;
    segments.push({ x1: a.sx, y1: a.sy, x2: b.sx, y2: b.sy, color: b.color });
  }

  return { coords, fullPath, segments };
}

const RouteGraphic = memo(function RouteGraphic({
  points,
  size,
  transparent,
}: {
  points: ShareRoutePoint[];
  size: number;
  transparent: boolean;
}) {
  const pad = Math.max(8, size * 0.1);
  const { coords, fullPath, segments } = useMemo(
    () => buildSvgPaths(points, size, pad),
    [points, size, pad]
  );

  if (coords.length < 2) {
    return (
      <View style={[styles.emptyRoute, { width: size, height: size }]}>
        <Text style={styles.emptyRouteText}>TELEMETRY RIDE</Text>
      </View>
    );
  }

  const start = coords[0];
  const end = coords[coords.length - 1];
  const strokeW = Math.max(2.4, size * 0.022);

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Path
        d={fullPath}
        fill="none"
        stroke="rgba(56, 189, 248, 0.22)"
        strokeWidth={strokeW * 2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d={fullPath}
        fill="none"
        stroke={transparent ? 'rgba(8, 10, 15, 0.72)' : 'rgba(8, 10, 15, 0.88)'}
        strokeWidth={strokeW * 1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {segments.map((seg, i) => (
        <Line
          key={i}
          x1={seg.x1}
          y1={seg.y1}
          x2={seg.x2}
          y2={seg.y2}
          stroke={seg.color}
          strokeWidth={strokeW}
          strokeLinecap="round"
        />
      ))}
      {coords.map((p, i) =>
        p.highlight ? (
          <Circle
            key={`hl-${i}`}
            cx={p.sx}
            cy={p.sy}
            r={strokeW * 0.9}
            fill={colors.gold}
            stroke={colors.bg}
            strokeWidth={1.2}
          />
        ) : null
      )}
      <Circle cx={start.sx} cy={start.sy} r={strokeW * 1.05} fill={colors.green} stroke={colors.bg} strokeWidth={1.3} />
      <Circle cx={end.sx} cy={end.sy} r={strokeW * 1.15} fill={colors.accent} stroke={colors.bg} strokeWidth={1.3} />
    </Svg>
  );
});

const BrandMark = memo(function BrandMark({ compact }: { compact?: boolean }) {
  const s = compact ? 12 : 14;
  return (
    <View style={styles.brandRow}>
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Path
          d="M5 17 A9 9 0 1 1 19.5 11"
          fill="none"
          stroke={colors.accent}
          strokeWidth={3.2}
          strokeLinecap="round"
        />
        <Path
          d="M20.2 13.8 A9 9 0 0 1 19 17.5"
          fill="none"
          stroke={colors.red}
          strokeWidth={3.2}
          strokeLinecap="round"
        />
      </Svg>
      <Text style={[styles.brandText, compact && styles.brandTextCompact]}>DICEY WHEELS</Text>
    </View>
  );
});

/** Live WYSIWYG preview matching RideShareCardRenderer.kt for 9:16 vertical and 16:9 widescreen cards. */
export const ShareCardPreview = memo(function ShareCardPreview({ spec, maxHeight, maxWidth }: Props) {
  const ratio = spec.width / spec.height;
  let cardW = maxWidth;
  let cardH = cardW / ratio;
  if (cardH > maxHeight) {
    cardH = maxHeight;
    cardW = cardH * ratio;
  }

  const isWide = spec.format === 'wide_16_9';
  const isTransparent = spec.style === 'transparent';
  const hasPhoto = spec.style === 'photo' && Boolean(spec.backgroundPhotoUri);

  return (
    <View style={[styles.frame, { width: cardW, height: cardH }]}>
      {/* Background layer */}
      {isTransparent ? (
        <Svg width={cardW} height={cardH} style={StyleSheet.absoluteFill}>
          <Rect width={cardW} height={cardH} fill="#141821" />
          {Array.from({ length: Math.ceil(cardH / 16) }, (_, row) =>
            Array.from({ length: Math.ceil(cardW / 16) }, (_, col) =>
              (row + col) % 2 === 0 ? (
                <Rect key={`${row}-${col}`} x={col * 16} y={row * 16} width={16} height={16} fill="#1D2330" />
              ) : null
            )
          )}
        </Svg>
      ) : hasPhoto ? (
        <>
          <Image
            source={{ uri: spec.backgroundPhotoUri! }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
          <Svg width={cardW} height={cardH} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="photoScrim" x1="0" y1="0" x2={isWide ? '1' : '0'} y2={isWide ? '0' : '1'}>
                <Stop offset="0" stopColor="#080A0F" stopOpacity={isWide ? '0.6' : '0.78'} />
                <Stop offset="0.45" stopColor="#080A0F" stopOpacity={isWide ? '0.52' : '0.25'} />
                <Stop offset="1" stopColor="#080A0F" stopOpacity="0.90" />
              </LinearGradient>
            </Defs>
            <Rect width={cardW} height={cardH} fill="url(#photoScrim)" />
          </Svg>
        </>
      ) : (
        <Svg width={cardW} height={cardH} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="iceGlow" cx={isWide ? '28%' : '50%'} cy={isWide ? '50%' : '42%'} r="55%">
              <Stop offset="0" stopColor="#38BDF8" stopOpacity="0.18" />
              <Stop offset="0.5" stopColor="#818CF8" stopOpacity="0.06" />
              <Stop offset="1" stopColor="#080A0F" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width={cardW} height={cardH} fill={colors.bg} />
          <Rect width={cardW} height={cardH} fill="url(#iceGlow)" />
        </Svg>
      )}

      {/* Foreground layout */}
      {isWide ? (
        <View style={styles.wideLayout}>
          <View style={[styles.wideRouteBox, !isTransparent && styles.wideRouteCard]}>
            <RouteGraphic points={spec.routePoints} size={Math.min(cardW * 0.42, cardH - 36)} transparent={isTransparent} />
          </View>
          <View style={styles.wideRight}>
            <View style={styles.badgeRow}>
              <View style={styles.bikePill}>
                <Text style={styles.bikePillText} numberOfLines={1}>{spec.bikeLabel.toUpperCase()}</Text>
              </View>
              {spec.isSimulated && (
                <View style={styles.samplePill}>
                  <Text style={styles.samplePillText}>SAMPLE</Text>
                </View>
              )}
            </View>
            <Text style={styles.wideTitle} numberOfLines={1}>{spec.title}</Text>
            <Text style={styles.wideDate} numberOfLines={1}>{spec.dateLabel}</Text>
            <View style={styles.wideGrid}>
              {spec.stats.slice(0, 4).map((stat) => (
                <View key={stat.key} style={styles.gridCell}>
                  <Text style={styles.wideLabel}>{stat.label}</Text>
                  <Text
                    style={[styles.wideValue, stat.accentColor ? { color: stat.accentColor } : null]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {stat.value}
                    {stat.unit ? <Text style={styles.wideUnit}> {stat.unit}</Text> : null}
                  </Text>
                </View>
              ))}
            </View>
            {spec.secondaryPills.length > 0 && (
              <View style={styles.secondaryRow}>
                {spec.secondaryPills.map((pill) => (
                  <View key={pill.key} style={styles.secBlock}>
                    <Text style={styles.secLabel}>{pill.label}</Text>
                    <Text style={[styles.secVal, pill.accentColor ? { color: pill.accentColor } : null]} numberOfLines={1}>
                      {pill.value}{pill.unit ? ` ${pill.unit}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            <View style={styles.wideFooter}>
              <BrandMark compact />
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.storyLayout}>
          <View style={styles.storyHeader}>
            <View style={styles.badgeRow}>
              <View style={styles.bikePill}>
                <Text style={styles.bikePillText} numberOfLines={1}>{spec.bikeLabel.toUpperCase()}</Text>
              </View>
              {spec.isSimulated && (
                <View style={styles.samplePill}>
                  <Text style={styles.samplePillText}>SAMPLE</Text>
                </View>
              )}
            </View>
            <Text style={styles.storyTitle} numberOfLines={1}>{spec.title}</Text>
            <Text style={styles.storyDate} numberOfLines={1}>{spec.dateLabel}</Text>
          </View>

          <View style={styles.storyRouteWrap}>
            <RouteGraphic
              points={spec.routePoints}
              size={Math.min(cardW - 36, cardH * 0.37)}
              transparent={isTransparent}
            />
          </View>

          <View style={[styles.storyCard, !isTransparent && styles.storyCardOpaque]}>
            <View style={styles.storyGrid}>
              {spec.stats.slice(0, 4).map((stat) => (
                <View key={stat.key} style={styles.gridCell}>
                  <Text style={styles.storyLabel}>{stat.label}</Text>
                  <Text
                    style={[styles.storyValue, stat.accentColor ? { color: stat.accentColor } : null]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {stat.value}
                    {stat.unit ? <Text style={styles.storyUnit}> {stat.unit}</Text> : null}
                  </Text>
                </View>
              ))}
            </View>
            {spec.secondaryPills.length > 0 && (
              <View style={[styles.secondaryRow, !isTransparent && styles.secondaryDivider]}>
                {spec.secondaryPills.map((pill) => (
                  <View key={pill.key} style={styles.secBlock}>
                    <Text style={styles.secLabel}>{pill.label}</Text>
                    <Text style={[styles.secVal, pill.accentColor ? { color: pill.accentColor } : null]} numberOfLines={1}>
                      {pill.value}{pill.unit ? ` ${pill.unit}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.storyFooter}>
            <BrandMark />
          </View>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    borderRadius: radii.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    alignSelf: 'center',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  bikePill: {
    backgroundColor: 'rgba(26, 31, 43, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.45)',
    borderRadius: radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  bikePillText: { color: colors.accent, fontSize: 7.5, fontWeight: '800', letterSpacing: 0.6 },
  samplePill: {
    backgroundColor: 'rgba(26, 31, 43, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.5)',
    borderRadius: radii.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  samplePillText: { color: colors.purple, fontSize: 7.5, fontWeight: '800', letterSpacing: 0.6 },

  // Vertical 9:16 preview
  storyLayout: { flex: 1, paddingHorizontal: 14, paddingTop: 22, paddingBottom: 12, justifyContent: 'space-between' },
  storyHeader: { gap: 3 },
  storyTitle: { color: colors.text, fontSize: 15, fontWeight: '800', letterSpacing: -0.2 },
  storyDate: { color: colors.textSecondary, fontSize: 8.5, fontWeight: '500' },
  storyRouteWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  storyCard: { gap: 8, paddingVertical: 8 },
  storyCardOpaque: {
    backgroundColor: 'rgba(17, 20, 28, 0.86)',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  storyGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 7 },
  gridCell: { width: '50%', paddingRight: 6 },
  storyLabel: { color: colors.textMuted, fontSize: 7, fontWeight: '700', letterSpacing: 0.6 },
  storyValue: { ...numeral, fontSize: 16, fontWeight: '800' },
  storyUnit: { color: colors.textSecondary, fontSize: 8.5, fontWeight: '700' },
  storyFooter: { paddingTop: 4 },

  // Widescreen 16:9 preview
  wideLayout: { flex: 1, flexDirection: 'row', padding: 12, gap: 12 },
  wideRouteBox: { flex: 0.92, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  wideRouteCard: {
    backgroundColor: 'rgba(17, 20, 28, 0.78)',
    borderWidth: 1,
    borderColor: colors.border,
  },
  wideRight: { flex: 1.08, justifyContent: 'space-between', paddingVertical: 2 },
  wideTitle: { color: colors.text, fontSize: 13, fontWeight: '800', marginTop: 4 },
  wideDate: { color: colors.textSecondary, fontSize: 7.5, fontWeight: '500' },
  wideGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 5, marginTop: 6 },
  wideLabel: { color: colors.textMuted, fontSize: 6.5, fontWeight: '700', letterSpacing: 0.5 },
  wideValue: { ...numeral, fontSize: 13, fontWeight: '800' },
  wideUnit: { color: colors.textSecondary, fontSize: 7.5, fontWeight: '700' },
  wideFooter: { marginTop: 4 },

  // Shared secondary & footer
  secondaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: 4 },
  secondaryDivider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 7 },
  secBlock: { gap: 1 },
  secLabel: { color: colors.textMuted, fontSize: 6.5, fontWeight: '700', letterSpacing: 0.5 },
  secVal: { ...numeral, fontSize: 8.5, fontWeight: '700' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  brandText: { color: colors.textSecondary, fontSize: 8, fontWeight: '800', letterSpacing: 1.4 },
  brandTextCompact: { fontSize: 7, letterSpacing: 1.1 },
  emptyRoute: { alignItems: 'center', justifyContent: 'center' },
  emptyRouteText: { color: colors.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 1.2 },
});
