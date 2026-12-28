import React, { useMemo, useRef, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { getMetricValue } from '@/components/map/heatmapUtils';
import {
  convertElevation,
  convertSpeed,
  convertTemp,
  elevationUnitLabel,
  formatDuration,
  GRAVITY_MS2,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import { TelemetrySample, UnitSystem } from '@/types';

export type BikeTrace = 'speed' | 'rpm' | 'accel' | 'throttle' | 'elevation' | 'coolant';
export type WatchTrace = 'hr' | 'hrv';

const BIKE_TRACES: ReadonlyArray<{ id: BikeTrace; label: string }> = [
  { id: 'speed', label: 'Speed' },
  { id: 'rpm', label: 'RPM' },
  { id: 'accel', label: 'Accel / Brake' },
  { id: 'throttle', label: 'Throttle' },
  { id: 'elevation', label: 'Elevation' },
  { id: 'coolant', label: 'Coolant' },
];

export interface TelemetryChartProps {
  samples: TelemetrySample[];
  units?: UnitSystem;
  bikeTrace: BikeTrace;
  onChangeBikeTrace: (trace: BikeTrace) => void;
  watchTrace: WatchTrace;
  onChangeWatchTrace: (trace: WatchTrace) => void;
  hasHeartRate: boolean;
  hasRrData: boolean;
  /** Shared cursor: the same sample index the map pin uses. */
  activeSampleIndex: number | null;
  onScrub: (index: number) => void;
}

interface TraceSpec {
  label: string;
  unit: string;
  color: string;
  /** Splits green above zero from rose below it. */
  signed?: boolean;
  /** Anchors the axis at zero, for quantities where zero means none. */
  fromZero?: boolean;
  extract: (s: TelemetrySample) => number | null;
  format: (v: number) => string;
}

const whole = (v: number) => Math.round(v).toLocaleString('en-US');

function traceSpec(trace: BikeTrace | WatchTrace, units: UnitSystem): TraceSpec {
  const measured = (
    metric: Exclude<BikeTrace, 'elevation'> | WatchTrace,
    convert: (v: number) => number = (v) => v
  ) => (s: TelemetrySample) => {
    const value = getMetricValue(s, metric);
    return value === null ? null : convert(value);
  };
  switch (trace) {
    case 'speed':
      return {
        label: 'Bike speed', unit: speedUnitLabel(units), color: colors.accent, fromZero: true,
        extract: measured('speed', (v) => convertSpeed(v, units)), format: whole,
      };
    case 'rpm':
      return {
        label: 'Engine RPM', unit: 'rpm', color: colors.accent, fromZero: true,
        extract: measured('rpm'), format: whole,
      };
    case 'accel':
      return {
        label: 'Accel above, brake below', unit: 'G', color: colors.green, signed: true,
        extract: measured('accel', (v) => v / GRAVITY_MS2),
        format: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`,
      };
    case 'throttle':
      return {
        label: 'Throttle', unit: '%', color: colors.accent, fromZero: true,
        extract: measured('throttle'), format: whole,
      };
    case 'elevation':
      return {
        label: 'Elevation', unit: elevationUnitLabel(units), color: colors.accent,
        extract: (s) =>
          s.altitudeM !== null && Number.isFinite(s.altitudeM) ? convertElevation(s.altitudeM, units) : null,
        format: whole,
      };
    case 'coolant':
      return {
        label: 'Coolant', unit: tempUnitLabel(units), color: colors.accent,
        extract: measured('coolant', (v) => convertTemp(v, units)), format: whole,
      };
    case 'hr':
      return { label: 'Heart rate', unit: 'bpm', color: colors.hr, extract: measured('hr'), format: whole };
    case 'hrv':
      return { label: 'HRV · RR intervals', unit: 'ms', color: colors.purple, extract: measured('hrv'), format: whole };
  }
}

const PAD_X = 6;
const HEADER = 26;
const BIKE_PLOT = 128;
const PANEL_GAP = 10;
const WATCH_PLOT = 84;
const AXIS = 22;
/** Each bucket keeps its lowest and highest reading, so a one-second braking peak survives. */
const BUCKETS = 260;

interface Trace {
  line: string;
  area: string;
  min: number;
  max: number;
  toY: (value: number) => number;
}

function buildTrace(
  samples: TelemetrySample[],
  spec: TraceSpec,
  toX: (elapsedMs: number) => number,
  top: number,
  height: number
): Trace | null {
  const values = samples.map(spec.extract);
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value === null) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min === Infinity) return null;

  let low = spec.fromZero ? Math.min(0, min) : min;
  let high = max;
  if (spec.signed) {
    // Equal headroom each way keeps the size of braking and acceleration comparable.
    high = Math.max(Math.abs(min), Math.abs(max), 0.1);
    low = -high;
  } else if (high - low < 1e-3) {
    low -= 1;
    high += 1;
  }
  const toY = (value: number) => top + (1 - (value - low) / (high - low)) * height;
  const baseline = spec.signed ? toY(0) : top + height;

  const bucket = Math.max(1, Math.ceil(samples.length / BUCKETS));
  const lines: string[] = [];
  const areas: string[] = [];
  let run: number[] = [];
  const flush = () => {
    if (!run.length) return;
    const points: string[] = [];
    for (let i = 0; i < run.length; i += bucket) {
      const slice = run.slice(i, i + bucket);
      let lowest = slice[0];
      let highest = slice[0];
      for (const index of slice) {
        if (values[index]! < values[lowest]!) lowest = index;
        if (values[index]! > values[highest]!) highest = index;
      }
      const keep = new Set([lowest, highest]);
      // The ends of a run stay exact, so gaps begin and end where the data does.
      if (i === 0) keep.add(run[0]);
      if (i + bucket >= run.length) keep.add(run[run.length - 1]);
      for (const index of [...keep].sort((a, b) => a - b)) {
        points.push(`${toX(samples[index].elapsedMs).toFixed(1)} ${toY(values[index]!).toFixed(1)}`);
      }
    }
    // A lone reading still draws a dot through its round cap.
    lines.push(points.length > 1 ? `M ${points.join(' L ')}` : `M ${points[0]} h 0.1`);
    if (points.length > 1) {
      const from = toX(samples[run[0]].elapsedMs).toFixed(1);
      const to = toX(samples[run[run.length - 1]].elapsedMs).toFixed(1);
      areas.push(`M ${from} ${baseline.toFixed(1)} L ${points.join(' L ')} L ${to} ${baseline.toFixed(1)} Z`);
    }
    run = [];
  };
  for (let i = 0; i < samples.length; i++) {
    // Missing readings and pauses break the line instead of being bridged.
    const paused = i > 0 && (samples[i].segmentIndex ?? 0) !== (samples[i - 1].segmentIndex ?? 0);
    if (values[i] === null || paused) flush();
    if (values[i] !== null) run.push(i);
  }
  flush();
  return { line: lines.join(' '), area: areas.join(' '), min, max, toY };
}

/** Sample recorded closest to an elapsed time; elapsed time never decreases within a ride. */
export function nearestSampleIndex(samples: TelemetrySample[], elapsedMs: number): number {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle].elapsedMs < elapsedMs) low = middle + 1;
    else high = middle;
  }
  const before = low - 1;
  return before >= 0 && elapsedMs - samples[before].elapsedMs < samples[low].elapsedMs - elapsedMs
    ? before
    : low;
}

/** Bike trace above, watch trace below, one elapsed-time axis and one cursor through both. */
export const TelemetryChart = React.memo(function TelemetryChart({
  samples,
  units = 'metric',
  bikeTrace,
  onChangeBikeTrace,
  watchTrace: requestedWatchTrace,
  onChangeWatchTrace,
  hasHeartRate,
  hasRrData,
  activeSampleIndex,
  onScrub,
}: TelemetryChartProps) {
  // Fall back to whichever watch series this ride actually has.
  const watchTrace: WatchTrace =
    requestedWatchTrace === 'hr' && !hasHeartRate && hasRrData ? 'hrv'
      : requestedWatchTrace === 'hrv' && !hasRrData ? 'hr' : requestedWatchTrace;
  const [width, setWidth] = useState(0);
  const hasWatch = hasHeartRate || hasRrData;
  const bikeSpec = useMemo(() => traceSpec(bikeTrace, units), [bikeTrace, units]);
  const watchSpec = useMemo(() => traceSpec(watchTrace, units), [watchTrace, units]);

  const bikeTop = HEADER;
  const watchHeaderTop = bikeTop + BIKE_PLOT + PANEL_GAP;
  const watchTop = watchHeaderTop + HEADER;
  const plotBottom = hasWatch ? watchTop + WATCH_PLOT : bikeTop + BIKE_PLOT;
  const height = plotBottom + AXIS;

  const startMs = samples[0]?.elapsedMs ?? 0;
  const spanMs = Math.max(1, (samples[samples.length - 1]?.elapsedMs ?? 0) - startMs);
  const plotWidth = Math.max(1, width - PAD_X * 2);
  const toX = (elapsedMs: number) => PAD_X + ((elapsedMs - startMs) / spanMs) * plotWidth;

  const bike = useMemo(
    () => (width ? buildTrace(samples, bikeSpec, toX, bikeTop, BIKE_PLOT) : null),
    [samples, bikeSpec, width]
  );
  const watch = useMemo(
    () => (width && hasWatch ? buildTrace(samples, watchSpec, toX, watchTop, WATCH_PLOT) : null),
    [samples, watchSpec, width, hasWatch]
  );

  // The responder is created once; a drag must keep working while the selection re-renders us.
  const scrubTo = useRef<(x: number) => void>(() => {});
  scrubTo.current = (x) => {
    if (!samples.length || !width) return;
    const ratio = Math.max(0, Math.min(1, (x - PAD_X) / plotWidth));
    onScrub(nearestSampleIndex(samples, startMs + ratio * spanMs));
  };
  const responder = useRef(
    PanResponder.create({
      // Only sideways drags scrub, so the page still scrolls when a swipe starts on the chart.
      onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy),
      onPanResponderGrant: (event) => scrubTo.current(event.nativeEvent.locationX),
      onPanResponderMove: (event) => scrubTo.current(event.nativeEvent.locationX),
      onPanResponderTerminationRequest: () => false,
    })
  ).current;

  const active = activeSampleIndex === null ? undefined : samples[activeSampleIndex];
  const step = (direction: 1 | -1) => {
    if (!samples.length) return;
    const size = Math.max(1, Math.round(samples.length / 50));
    const from = activeSampleIndex ?? 0;
    onScrub(Math.max(0, Math.min(samples.length - 1, from + direction * size)));
  };

  const plot = (id: string, trace: Trace | null, spec: TraceSpec, top: number, plotHeight: number) => {
    if (!trace) {
      return (
        <SvgText
          x={width / 2}
          y={top + plotHeight / 2 + 4}
          fill={colors.textMuted}
          fontSize={13}
          textAnchor="middle"
        >
          Not recorded on this ride
        </SvgText>
      );
    }
    const zero = trace.toY(0);
    const curve = (color: string) => (
      <>
        <Path d={trace.area} fill={color} fillOpacity={0.12} />
        <Path
          d={trace.line}
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          fill="none"
        />
      </>
    );
    return spec.signed ? (
      <>
        <Defs>
          <ClipPath id={`${id}-above`}>
            <Rect x={0} y={top - 2} width={width} height={Math.max(0, zero - top + 2)} />
          </ClipPath>
          <ClipPath id={`${id}-below`}>
            <Rect x={0} y={zero} width={width} height={Math.max(0, top + plotHeight + 2 - zero)} />
          </ClipPath>
        </Defs>
        <G clipPath={`url(#${id}-above)`}>{curve(colors.green)}</G>
        <G clipPath={`url(#${id}-below)`}>{curve(colors.red)}</G>
        <Line x1={PAD_X} x2={width - PAD_X} y1={zero} y2={zero} stroke={colors.textMuted} strokeWidth={1} />
      </>
    ) : (
      <>
        <Line
          x1={PAD_X}
          x2={width - PAD_X}
          y1={top + plotHeight}
          y2={top + plotHeight}
          stroke={colors.border}
          strokeWidth={1}
        />
        {curve(spec.color)}
      </>
    );
  };

  const dot = (trace: Trace | null, spec: TraceSpec) => {
    const value = active ? spec.extract(active) : null;
    if (!active || !trace || value === null) return null;
    return (
      <Circle
        cx={toX(active.elapsedMs)}
        cy={trace.toY(value)}
        r={5}
        fill={spec.signed && value < 0 ? colors.red : spec.color}
        stroke={colors.surface}
        strokeWidth={2}
      />
    );
  };

  const ticks = width > 420 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];

  return (
    <View style={styles.card}>
      <TraceTabs options={BIKE_TRACES} selected={bikeTrace} onSelect={onChangeBikeTrace} />

      <View
        style={{ height }}
        onLayout={(event: LayoutChangeEvent) => {
          const next = Math.floor(event.nativeEvent.layout.width);
          if (next > 0 && next !== width) setWidth(next);
        }}
        {...responder.panHandlers}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={(event: GestureResponderEvent) => scrubTo.current(event.nativeEvent.locationX)}
          accessibilityRole="adjustable"
          accessibilityLabel="Ride timeline"
          accessibilityValue={{ text: active ? formatDuration(active.elapsedMs) : 'No moment selected' }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        >
          {/* Nothing below may become the touch target, or locationX would be relative to it. */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {width > 0 && (
              <Svg width={width} height={height}>
                {plot('bike', bike, bikeSpec, bikeTop, BIKE_PLOT)}
                {hasWatch && plot('watch', watch, watchSpec, watchTop, WATCH_PLOT)}
                {ticks.map((t) => (
                  <SvgText
                    key={t}
                    x={PAD_X + t * plotWidth}
                    y={plotBottom + 16}
                    fill={colors.textMuted}
                    fontSize={11}
                    textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                  >
                    {formatDuration(startMs + t * spanMs)}
                  </SvgText>
                ))}
                {active && (
                  <Line
                    x1={toX(active.elapsedMs)}
                    x2={toX(active.elapsedMs)}
                    y1={bikeTop - 4}
                    y2={plotBottom}
                    stroke={colors.text}
                    strokeWidth={1.5}
                  />
                )}
                {dot(bike, bikeSpec)}
                {hasWatch && dot(watch, watchSpec)}
              </Svg>
            )}
            <TraceHeader top={0} spec={bikeSpec} trace={bike} active={active} />
            {hasWatch && <TraceHeader top={watchHeaderTop} spec={watchSpec} trace={watch} active={active} />}
          </View>
        </Pressable>
      </View>

      {hasWatch ? (
        <>
          <TraceTabs
            options={[
              { id: 'hr' as const, label: '♥ Heart rate', disabled: !hasHeartRate },
              { id: 'hrv' as const, label: 'HRV (RR)', disabled: !hasRrData },
            ]}
            selected={watchTrace}
            onSelect={onChangeWatchTrace}
          />
          {!hasRrData && <Text style={styles.hint}>No RR intervals recorded. The watch sent BPM only.</Text>}
        </>
      ) : (
        <Text style={styles.hint}>No watch data on this ride. Connect your watch before riding to compare heart rate here.</Text>
      )}
    </View>
  );
});

/** Names the trace; shows its range, or the exact value while a moment is selected. */
function TraceHeader({
  top,
  spec,
  trace,
  active,
}: {
  top: number;
  spec: TraceSpec;
  trace: Trace | null;
  active: TelemetrySample | undefined;
}) {
  const value = active ? spec.extract(active) : null;
  return (
    <View style={[styles.header, { top }]}>
      <View style={[styles.swatch, { backgroundColor: spec.color }]} />
      {spec.signed && <View style={[styles.swatch, { backgroundColor: colors.red }]} />}
      <Text style={styles.name}>{spec.label}</Text>
      {active ? (
        <Text style={styles.value}>
          {value === null ? '—' : spec.format(value)}
          {value === null ? null : <Text style={styles.unit}> {spec.unit}</Text>}
        </Text>
      ) : trace ? (
        <Text style={styles.range}>
          {spec.format(trace.min)} to {spec.format(trace.max)} {spec.unit}
        </Text>
      ) : null}
    </View>
  );
}

function TraceTabs<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: ReadonlyArray<{ id: T; label: string; disabled?: boolean }>;
  selected: T;
  onSelect: (id: T) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.tabsBleed}
      contentContainerStyle={styles.tabs}
    >
      {options.map(({ id, label, disabled = false }) => {
        const current = id === selected && !disabled;
        return (
          <Pressable
            key={id}
            onPress={() => onSelect(id)}
            disabled={disabled}
            hitSlop={{ top: 5, bottom: 5 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: current, disabled }}
            style={[styles.tab, current && styles.tabSelected]}
          >
            <Text style={[styles.tabText, current && styles.tabTextSelected, disabled && styles.tabTextDisabled]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  header: {
    position: 'absolute',
    left: PAD_X,
    right: PAD_X,
    height: HEADER - 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  swatch: { width: 10, height: 3, borderRadius: 2 },
  name: { flex: 1, color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  value: { ...numeral, fontSize: 15 },
  unit: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  range: { color: colors.textMuted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { ...body, fontSize: 12, lineHeight: 17, color: colors.textMuted },
  tabsBleed: { marginHorizontal: -spacing.md },
  tabs: { gap: spacing.xs, paddingHorizontal: spacing.md },
  tab: { minHeight: 38, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.pill },
  tabSelected: { backgroundColor: colors.accentMuted },
  tabText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  tabTextSelected: { color: colors.accentBright, fontWeight: '700' },
  tabTextDisabled: { color: colors.textMuted, opacity: 0.6 },
});
