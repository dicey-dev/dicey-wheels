import { memo, useMemo, useRef, useState } from 'react';
import {
  type GestureResponderEvent, type LayoutChangeEvent, PanResponder, Pressable, StyleSheet, Text, View,
} from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { tapHaptic } from '@/components/live/shared';
import { getMetricValue, rideMetricRange } from '@/components/map/heatmapUtils';
import { starPath } from '@/components/map/StaticRouteMap';
import { formatDuration } from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';
import type { BikeProfile, RideStats, TelemetrySample, UnitSystem } from '@/types';
import {
  buildCurve, type ChartScale, curveAnchors, curveArea, curveLine, type CurveRun, curveYAt, elevationBackdrop,
  findExtremes, highlightMarkers, nearestSampleIndex, niceScale,
} from './chartMath';
import { curveGradient, metricAverage, metricSpec, type MetricSpec, momentReadout, type RideMetric } from './rideMetrics';

const PLOT = 180;
/** Room above the plot for the peak's own label. */
const TOP = 18;
const AXIS = 22;
const HEIGHT = TOP + PLOT + AXIS;
const BOTTOM = TOP + PLOT;
const LEFT = 32;
/** A star is small; the finger that wants it is not. */
const STAR_REACH = 16;
/** Lower edge of zones 1 to 5, as a share of maximum heart rate. */
const ZONE_EDGES = [0, 0.6, 0.7, 0.8, 0.9];

interface Series {
  spec: MetricSpec;
  scale: ChartScale;
  runs: CurveRun[];
  average: number | null;
  peak: { index: number; value: number };
  trough: { index: number; value: number };
  toY: (shown: number) => number;
}

function buildSeries(
  samples: TelemetrySample[], stats: RideStats, metric: RideMetric, units: UnitSystem, toX: (ms: number) => number
): Series | null {
  const spec = metricSpec(metric, units);
  const values = samples.map((sample) => {
    const raw = getMetricValue(sample, metric);
    return raw === null ? null : spec.convert(raw);
  });
  const extremes = findExtremes(values);
  if (!extremes) return null;
  const scale = niceScale(extremes.min, extremes.max, spec.scale);
  const toY = (shown: number) => BOTTOM - ((shown - scale.low) / (scale.high - scale.low)) * PLOT;
  return {
    spec,
    scale,
    toY,
    runs: buildCurve({ samples, values, toX, toY, anchors: curveAnchors(values) }),
    average: metricAverage(spec, stats, samples, values),
    peak: { index: extremes.maxIndex, value: extremes.max },
    trough: { index: extremes.minIndex, value: extremes.min },
  };
}

interface PlotProps {
  samples: TelemetrySample[];
  width: number;
  right: number;
  series: Series | null;
  overlay: Series | null;
  maxHrBpm: number;
  toX: (elapsedMs: number) => number;
}

/** Everything that stays put while a finger moves. */
const Plot = memo(function Plot({ samples, width, right, series, overlay, maxHrBpm, toX }: PlotProps) {
  const metric = series?.spec.metric;
  const terrain = useMemo(
    () => (metric === 'elevation' ? null : elevationBackdrop(samples, toX, TOP, PLOT)),
    [samples, toX, metric]
  );
  const stars = useMemo(() => highlightMarkers(samples), [samples]);
  const gradient = useMemo(
    () => (series && series.spec.metric !== 'accel'
      ? curveGradient(series.spec, series.scale, rideMetricRange(samples, series.spec.metric)) : []),
    [series, samples]
  );
  const startMs = samples[0]?.elapsedMs ?? 0;
  const endMs = samples[samples.length - 1]?.elapsedMs ?? 0;
  const times = [0, 0.5, 1].map((t) => startMs + t * (endMs - startMs));

  const axisText = { fontFamily: fonts.regular, fontSize: 10.5, fill: colors.textMuted } as const;
  const signed = metric === 'accel';
  const zeroY = series ? series.toY(0) : BOTTOM;
  const split = (zeroY - TOP) / PLOT;
  const averageY = series?.average != null ? series.toY(series.average) : null;
  const averageText = series?.average != null ? `Avg ${series.spec.format(series.average)}` : '';
  const pillWidth = averageText.length * 5.9 + 14;

  const extremeLabel = (point: { index: number; value: number }, below: boolean, color: string) => {
    if (!series) return null;
    const x = toX(samples[point.index].elapsedMs);
    const y = series.toY(point.value);
    const nearRight = x > right - 36;
    const atStart = x < LEFT + 36;
    return (
      <G key={below ? 'trough' : 'peak'}>
        <Circle cx={x} cy={y} r={3.6} fill={colors.bg} stroke={color} strokeWidth={2} />
        {/* A trough sits just above the stars and the time axis, so its label goes beside it. */}
        <SvgText x={atStart ? x + 8 : below || nearRight ? x - 8 : x} y={below ? y + 4 : y - 8}
          textAnchor={atStart ? 'start' : below || nearRight ? 'end' : 'middle'} fill={colors.text}
          fontFamily={fonts.semibold} fontSize={11.5}>
          {series.spec.format(point.value)}
        </SvgText>
      </G>
    );
  };

  return (
    <Svg width={width} height={HEIGHT}>
      <Defs>
        <LinearGradient id="stroke" gradientUnits="userSpaceOnUse" x1="0" y1={TOP} x2="0" y2={BOTTOM}>
          {signed ? [
            <Stop key="a" offset={0} stopColor={colors.green} />,
            <Stop key="b" offset={split} stopColor={colors.green} />,
            <Stop key="c" offset={split} stopColor={colors.red} />,
            <Stop key="d" offset={1} stopColor={colors.red} />,
          ] : gradient.map(({ offset, color }) => <Stop key={offset} offset={offset} stopColor={color} />)}
        </LinearGradient>
        <LinearGradient id="fill" gradientUnits="userSpaceOnUse" x1="0" y1={TOP} x2="0" y2={BOTTOM}>
          {signed ? [
            <Stop key="a" offset={0} stopColor={colors.green} stopOpacity={0.42} />,
            <Stop key="b" offset={split} stopColor={colors.green} stopOpacity={0.03} />,
            <Stop key="c" offset={split} stopColor={colors.red} stopOpacity={0.03} />,
            <Stop key="d" offset={1} stopColor={colors.red} stopOpacity={0.42} />,
          ] : gradient.map(({ offset, color }) => (
            <Stop key={offset} offset={offset} stopColor={color} stopOpacity={0.36 * (1 - offset) ** 1.2 + 0.015} />
          ))}
        </LinearGradient>
      </Defs>

      {metric === 'hr' && series && ZONE_EDGES.map((edge, i) => {
        const top = Math.max(TOP, series.toY(i < 4 ? ZONE_EDGES[i + 1] * maxHrBpm : Infinity));
        const bottom = Math.min(BOTTOM, series.toY(edge * maxHrBpm));
        if (bottom - top < 1) return null;
        return (
          <G key={edge}>
            <Rect x={LEFT} y={top} width={right - LEFT} height={bottom - top} fill={colors.hr}
              fillOpacity={0.015 + i * 0.022} />
            {bottom - top > 13 && (
              <SvgText {...axisText} x={right + 6} y={(top + bottom) / 2 + 3.5} fill={colors.hr}
                fillOpacity={0.45 + i * 0.12}>{`Z${i + 1}`}</SvgText>
            )}
          </G>
        );
      })}
      {terrain && <Path d={terrain} fill="#FFFFFF" fillOpacity={0.055} />}

      {series?.scale.ticks.map((tick) => {
        const y = series.toY(tick);
        const centre = signed && tick === 0;
        return (
          <G key={tick}>
            <Line x1={LEFT} x2={right} y1={y} y2={y} stroke="#FFFFFF" strokeOpacity={centre ? 0.3 : 0.07} strokeWidth={1} />
            <SvgText {...axisText} x={LEFT - 7} y={y + 3.5} textAnchor="end">{series.spec.tick(tick)}</SvgText>
          </G>
        );
      })}

      {series ? (
        <>
          <Path d={curveArea(series.runs, signed ? zeroY : BOTTOM)} fill="url(#fill)" />
          {overlay && (
            <Path d={curveLine(overlay.runs)} stroke={colors.hr} strokeOpacity={0.9} strokeWidth={1.5}
              strokeDasharray="3 3.5" strokeLinecap="round" fill="none" />
          )}
          <Path d={curveLine(series.runs)} stroke="url(#stroke)" strokeWidth={2.4} strokeLinejoin="round"
            strokeLinecap="round" fill="none" />
        </>
      ) : (
        <SvgText x={width / 2} y={TOP + PLOT / 2} textAnchor="middle" fill={colors.textMuted} fontFamily={fonts.regular}
          fontSize={14}>Not recorded on this ride</SvgText>
      )}

      {overlay?.scale.ticks.map((tick) => (
        <SvgText key={tick} {...axisText} x={right + 6} y={overlay.toY(tick) + 3.5} fill={colors.hr} fillOpacity={0.85}>
          {overlay.spec.tick(tick)}
        </SvgText>
      ))}

      {averageY !== null && (
        <>
          <Line x1={LEFT} x2={right} y1={averageY} y2={averageY} stroke="#FFFFFF" strokeOpacity={0.5} strokeWidth={1}
            strokeDasharray="5 4" />
          <Rect x={right - pillWidth} y={averageY - 9} width={pillWidth} height={18} rx={9} fill={colors.surfaceElevated}
            stroke="#FFFFFF" strokeOpacity={0.16} />
          <SvgText x={right - pillWidth / 2} y={averageY + 3.8} textAnchor="middle" fill={colors.text}
            fontFamily={fonts.medium} fontSize={11}>{averageText}</SvgText>
        </>
      )}

      {series && series.peak.value !== series.trough.value && extremeLabel(series.peak, false, signed ? colors.green : colors.text)}
      {series && signed && series.trough.value < 0 && extremeLabel(series.trough, true, colors.red)}

      <Line x1={LEFT} x2={right} y1={BOTTOM} y2={BOTTOM} stroke="#FFFFFF" strokeOpacity={0.12} strokeWidth={1} />
      {stars.map(({ index, elapsedMs }) => {
        const x = toX(elapsedMs);
        return (
          <G key={index}>
            <Line x1={x} x2={x} y1={TOP} y2={BOTTOM - 7} stroke={colors.gold} strokeOpacity={0.28} strokeWidth={1}
              strokeDasharray="2 3" />
            <Path d={starPath(x, BOTTOM, 6.5)} fill={colors.goldBright} stroke={colors.bg} strokeWidth={1.5} />
          </G>
        );
      })}
      {times.map((ms, i) => (
        <SvgText key={i} {...axisText} x={[LEFT, (LEFT + right) / 2, right][i]} y={HEIGHT - 3}
          textAnchor={(['start', 'middle', 'end'] as const)[i]}>{formatDuration(ms)}</SvgText>
      ))}
    </Svg>
  );
});

export interface TelemetryChartProps {
  samples: TelemetrySample[];
  stats: RideStats;
  metric: RideMetric;
  units: UnitSystem;
  profile: BikeProfile;
  maxHrBpm: number;
  activeSampleIndex: number | null;
  /** Null clears the selection. */
  onScrub: (index: number | null) => void;
  playing: boolean;
  onTogglePlay: () => void;
}

/** The ride over time: one recorded channel in front, the road's profile behind, heart rate on request. */
export const TelemetryChart = memo(function TelemetryChart({
  samples, stats, metric, units, profile, maxHrBpm, activeSampleIndex, onScrub, playing, onTogglePlay,
}: TelemetryChartProps) {
  const [width, setWidth] = useState(0);
  const [heartOn, setHeartOn] = useState(false);
  const hasHeart = useMemo(() => samples.some((sample) => getMetricValue(sample, 'hr') !== null), [samples]);

  // The right gutter depends on the ride, never on the toggle, so switching heart rate on moves nothing.
  const right = Math.max(LEFT + 1, width - (hasHeart ? 28 : 6));
  const startMs = samples[0]?.elapsedMs ?? 0;
  const spanMs = Math.max(1, (samples[samples.length - 1]?.elapsedMs ?? 0) - startMs);
  const toX = useMemo(
    () => (elapsedMs: number) => LEFT + ((elapsedMs - startMs) / spanMs) * (right - LEFT),
    [startMs, spanMs, right]
  );
  const series = useMemo(
    () => (width ? buildSeries(samples, stats, metric, units, toX) : null), [samples, stats, metric, units, toX, width]
  );
  const showHeart = heartOn && hasHeart && metric !== 'hr';
  const overlay = useMemo(
    () => (width && showHeart ? buildSeries(samples, stats, 'hr', units, toX) : null),
    [samples, stats, units, toX, width, showHeart]
  );
  const stars = useMemo(() => highlightMarkers(samples), [samples]);

  // The responder is created once; a drag must keep working while the selection re-renders us.
  const scrubTo = useRef<(x: number, tap?: boolean) => void>(() => {});
  scrubTo.current = (x, tap = false) => {
    if (!samples.length || !width) return;
    const star = tap ? stars.find(({ elapsedMs }) => Math.abs(toX(elapsedMs) - x) <= STAR_REACH) : undefined;
    const ratio = Math.max(0, Math.min(1, (x - LEFT) / (right - LEFT)));
    onScrub(star ? star.index : nearestSampleIndex(samples, startMs + ratio * spanMs));
  };
  const dragFrom = useRef(0);
  const responder = useRef(
    PanResponder.create({
      // Only sideways drags scrub, so the page still scrolls when a swipe starts on the chart.
      onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy),
      onPanResponderGrant: (event) => {
        dragFrom.current = event.nativeEvent.locationX;
        tapHaptic();
        scrubTo.current(dragFrom.current);
      },
      // Measured from where the drag began, so leaving the chart sideways cannot make it jump.
      onPanResponderMove: (_, { dx }) => scrubTo.current(dragFrom.current + dx),
      onPanResponderTerminationRequest: () => false,
    })
  ).current;
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);
  const endTouch = ({ nativeEvent: { locationX, pageX, pageY, timestamp } }: GestureResponderEvent) => {
    const start = touch.current;
    touch.current = null;
    if (start && Math.hypot(pageX - start.x, pageY - start.y) < 8 && timestamp - start.at < 350) {
      scrubTo.current(locationX, true);
    }
  };

  const active = activeSampleIndex === null ? undefined : samples[activeSampleIndex];
  const readout = active ? momentReadout(active, metric, units, profile).join(' · ') : null;
  const step = (direction: 1 | -1) => {
    if (!samples.length) return;
    const size = Math.max(1, Math.round(samples.length / 50));
    onScrub(Math.max(0, Math.min(samples.length - 1, (activeSampleIndex ?? 0) + direction * size)));
  };

  const cursorX = active ? toX(active.elapsedMs) : 0;
  const cursorY = active && series ? curveYAt(series.runs, cursorX) : null;
  const heartY = active && overlay ? curveYAt(overlay.runs, cursorX) : null;

  return (
    <View>
      <View style={styles.header}>
        {readout ? (
          <Pressable style={styles.readout} onPress={() => onScrub(null)} accessibilityRole="button"
            accessibilityLabel={readout} accessibilityHint="Clears the selected moment">
            <Text style={styles.moment} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
              maxFontSizeMultiplier={1.15}>{readout}</Text>
          </Pressable>
        ) : (
          <View style={styles.readout} accessible>
            {series && (
              <Text style={styles.moment} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
                maxFontSizeMultiplier={1.15}>
                {series.average !== null && (
                  <><Text style={styles.quiet}>Avg </Text>{series.spec.format(series.average)}<Text style={styles.quiet}>{'   '}</Text></>
                )}
                <Text style={styles.quiet}>Peak </Text>{series.spec.format(series.peak.value)}
                {metric === 'accel' && <><Text style={styles.quiet}> / </Text>{series.spec.format(series.trough.value)}</>}
                <Text style={styles.quiet}> {series.spec.unit}</Text>
              </Text>
            )}
          </View>
        )}
        <Pressable style={({ pressed }) => [styles.chip, playing && styles.chipOn, pressed && styles.pressed]}
          onPress={() => { tapHaptic(); onTogglePlay(); }} disabled={samples.length < 2} hitSlop={6}
          accessibilityRole="button" accessibilityLabel={playing ? 'Pause replay' : 'Replay ride'}>
          <Ionicons name={playing ? 'pause' : 'play'} size={14} color={colors.accent} />
          {!readout && <Text style={styles.chipText} maxFontSizeMultiplier={1.15}>Replay</Text>}
        </Pressable>
        {hasHeart && metric !== 'hr' && (
          <Pressable style={({ pressed }) => [styles.chip, heartOn && styles.heartOn, pressed && styles.pressed]}
            onPress={() => { tapHaptic(); setHeartOn((on) => !on); }} hitSlop={6} accessibilityRole="switch"
            accessibilityState={{ checked: heartOn }} accessibilityLabel="Heart rate on the chart">
            <Ionicons name={heartOn ? 'heart' : 'heart-outline'} size={14} color={colors.hr} />
            {!readout && <Text style={[styles.chipText, heartOn && styles.chipTextOn]} maxFontSizeMultiplier={1.15}>HR</Text>}
          </Pressable>
        )}
      </View>

      <View style={styles.plot} onLayout={(event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width))}
        {...responder.panHandlers}
        onTouchStart={({ nativeEvent: { pageX, pageY, timestamp } }) => { touch.current = { x: pageX, y: pageY, at: timestamp }; }}
        onTouchEnd={endTouch} onTouchCancel={() => { touch.current = null; }}
        accessible accessibilityRole="adjustable" accessibilityLabel={`${series?.spec.name ?? 'Ride'} over time`}
        accessibilityValue={{ text: readout ?? 'Nothing selected' }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => step(nativeEvent.actionName === 'increment' ? 1 : -1)}>
        {width > 0 && (
          // Touches land on the wrapper, so their x is always measured from its own left edge.
          <View pointerEvents="none">
            <Plot samples={samples} width={width} right={right} series={series} overlay={overlay} maxHrBpm={maxHrBpm}
              toX={toX} />
            {active && (
              <Svg width={width} height={HEIGHT} style={StyleSheet.absoluteFill}>
                <Line x1={cursorX} x2={cursorX} y1={TOP - 8} y2={BOTTOM} stroke="#FFFFFF" strokeOpacity={0.55}
                  strokeWidth={1} />
                {heartY !== null && <Circle cx={cursorX} cy={heartY} r={4} fill={colors.hr} stroke={colors.bg} strokeWidth={1.5} />}
                {cursorY !== null && (
                  <>
                    <Circle cx={cursorX} cy={cursorY} r={12} fill={colors.accent} fillOpacity={0.2} />
                    <Circle cx={cursorX} cy={cursorY} r={6} fill="#FFFFFF" />
                    <Circle cx={cursorX} cy={cursorY} r={2.8} fill="#10B981" />
                  </>
                )}
              </Svg>
            )}
          </View>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 44 },
  readout: { flex: 1, height: 44, justifyContent: 'center' },
  moment: { ...numeral, fontSize: 14 },
  quiet: { color: colors.textMuted, fontFamily: fonts.regular },
  chip: {
    height: 32, minWidth: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    paddingHorizontal: 10, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  heartOn: { borderColor: colors.hrBorder, backgroundColor: colors.hrMuted },
  chipText: { color: colors.textSecondary, fontFamily: fonts.medium, fontSize: 13 },
  chipTextOn: { color: colors.text },
  pressed: { opacity: 0.65 },
  plot: { height: HEIGHT },
});
