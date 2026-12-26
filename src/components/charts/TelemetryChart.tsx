import React, { useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import { TelemetrySample, UnitSystem } from '@/types';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import {
  convertElevation,
  convertSpeed,
  convertTemp,
  elevationUnitLabel,
  formatDuration,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';

export type ChartMetricKey = 'speed' | 'rpm' | 'accel' | 'throttle' | 'elevation' | 'coolant';

export interface TelemetryChartProps {
  samples: TelemetrySample[];
  metric: ChartMetricKey;
  units?: UnitSystem;
  activeIndex: number | null;
  onScrubIndex?: (index: number) => void;
  height?: number;
}

interface MetricSpec {
  label: string;
  unit: string;
  color: string;
  zeroLine?: boolean;
  extract: (s: TelemetrySample) => number | null;
  format: (v: number) => string;
}

function getSpec(metric: ChartMetricKey, units: UnitSystem): MetricSpec {
  switch (metric) {
    case 'speed':
      return {
        label: 'Speed',
        unit: speedUnitLabel(units),
        color: colors.accentBright,
        extract: (s) => convertSpeed(s.speedKmh, units),
        format: (v) => v.toFixed(0),
      };
    case 'rpm':
      return {
        label: 'Engine RPM',
        unit: 'rpm',
        color: colors.gold,
        extract: (s) => s.rpm,
        format: (v) => Math.round(v).toLocaleString(),
      };
    case 'accel':
      return {
        label: 'Accel / Braking',
        unit: 'm/s²',
        color: colors.green,
        zeroLine: true,
        extract: (s) => s.accelMs2,
        format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`,
      };
    case 'throttle':
      return {
        label: 'Throttle',
        unit: '%',
        color: colors.cyan,
        extract: (s) => s.throttlePct,
        format: (v) => v.toFixed(0),
      };
    case 'elevation':
      return {
        label: 'Elevation',
        unit: elevationUnitLabel(units),
        color: colors.purple,
        extract: (s) => (s.altitudeM !== null ? convertElevation(s.altitudeM, units) : null),
        format: (v) => v.toFixed(0),
      };
    case 'coolant':
      return {
        label: 'Coolant Temp',
        unit: tempUnitLabel(units),
        color: colors.red,
        extract: (s) => (s.coolantTempC !== null ? convertTemp(s.coolantTempC, units) : null),
        format: (v) => v.toFixed(0),
      };
  }
}

const PAD_X = 8;
const PAD_TOP = 14;
const PAD_BOTTOM = 16;

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  samples,
  metric,
  units = 'metric',
  activeIndex,
  onScrubIndex,
  height = 170,
}) => {
  const [width, setWidth] = useState(320);
  const spec = useMemo(() => getSpec(metric, units), [metric, units]);

  const series = useMemo(() => {
    const raw: Array<{ sampleIdx: number; value: number }> = [];
    for (let i = 0; i < samples.length; i++) {
      const v = spec.extract(samples[i]);
      if (v !== null && Number.isFinite(v)) {
        raw.push({ sampleIdx: i, value: v });
      }
    }
    if (raw.length === 0) {
      return { pts: [], dataMinV: 0, dataMaxV: 0, axisMinV: 0, axisMaxV: 1, avgV: 0 };
    }

    // Downsample to <= 160 points for smooth SVG paths
    const maxPts = 160;
    const step = raw.length > maxPts ? raw.length / maxPts : 1;
    const pts: Array<{ sampleIdx: number; value: number }> = [];
    let sum = 0;
    let dataMinV = Infinity;
    let dataMaxV = -Infinity;
    for (const item of raw) {
      sum += item.value;
      if (item.value < dataMinV) dataMinV = item.value;
      if (item.value > dataMaxV) dataMaxV = item.value;
    }
    for (let c = 0; c < raw.length; c += step) {
      pts.push(raw[Math.floor(c)]);
    }
    if (pts[pts.length - 1]?.sampleIdx !== raw[raw.length - 1].sampleIdx) {
      pts.push(raw[raw.length - 1]);
    }
    let axisMinV = dataMinV;
    let axisMaxV = dataMaxV;
    if (spec.zeroLine) {
      axisMinV = Math.min(axisMinV, -1);
      axisMaxV = Math.max(axisMaxV, 1);
    }
    if (Math.abs(axisMaxV - axisMinV) < 1e-3) {
      axisMinV -= 0.5;
      axisMaxV += 0.5;
    }
    return { pts, dataMinV, dataMaxV, axisMinV, axisMaxV, avgV: sum / raw.length };
  }, [samples, spec]);

  const plotW = Math.max(10, width - PAD_X * 2);
  const plotH = Math.max(10, height - PAD_TOP - PAD_BOTTOM);

  const toX = (sampleIdx: number) => {
    if (samples.length <= 1) return PAD_X;
    return PAD_X + (sampleIdx / (samples.length - 1)) * plotW;
  };
  const toY = (v: number) => {
    const norm = (v - series.axisMinV) / (series.axisMaxV - series.axisMinV);
    return PAD_TOP + (1 - norm) * plotH;
  };

  const { linePath, areaPath } = useMemo(() => {
    if (series.pts.length < 2) return { linePath: '', areaPath: '' };
    const cmds = series.pts.map(
      (p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.sampleIdx).toFixed(1)} ${toY(p.value).toFixed(1)}`
    );
    const line = cmds.join(' ');
    const baseY = spec.zeroLine ? toY(0) : PAD_TOP + plotH;
    const firstX = toX(series.pts[0].sampleIdx).toFixed(1);
    const lastX = toX(series.pts[series.pts.length - 1].sampleIdx).toFixed(1);
    const area = `${line} L ${lastX} ${baseY.toFixed(1)} L ${firstX} ${baseY.toFixed(1)} Z`;
    return { linePath: line, areaPath: area };
  }, [series, width, height, spec.zeroLine]);

  const handleTouchX = (x: number) => {
    if (!onScrubIndex || samples.length === 0) return;
    const ratio = Math.max(0, Math.min(1, (x - PAD_X) / plotW));
    const idx = Math.round(ratio * (samples.length - 1));
    onScrubIndex(idx);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => handleTouchX(evt.nativeEvent.locationX),
        onPanResponderMove: (evt) => handleTouchX(evt.nativeEvent.locationX),
      }),
    [samples.length, plotW, onScrubIndex]
  );

  const activeSample =
    activeIndex !== null && samples[activeIndex] ? samples[activeIndex] : null;
  const activeVal = activeSample ? spec.extract(activeSample) : null;

  const onLayout = (e: LayoutChangeEvent) => {
    const nextW = Math.floor(e.nativeEvent.layout.width);
    if (nextW > 0 && nextW !== width) setWidth(nextW);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>{spec.label.toUpperCase()}</Text>
          {activeSample && activeVal !== null ? (
            <Text style={[styles.readout, { color: spec.color }]}>
              {spec.format(activeVal)} {spec.unit}{' '}
              <Text style={styles.timeSub}>@ {formatDuration(activeSample.elapsedMs)}</Text>
            </Text>
          ) : (
            <Text style={styles.statsSub}>
              MAX {spec.format(series.dataMaxV)} · AVG {spec.format(series.avgV)} · MIN{' '}
              {spec.format(series.dataMinV)} {spec.unit}
            </Text>
          )}
        </View>
        <Text style={styles.hint}>Drag to scrub</Text>
      </View>

      <View
        style={{ height, width: '100%' }}
        onLayout={onLayout}
        {...panResponder.panHandlers}
      >
        {series.pts.length < 2 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No {spec.label.toLowerCase()} data in this ride</Text>
          </View>
        ) : (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id={`grad-${metric}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={spec.color} stopOpacity="0.32" />
                <Stop offset="1" stopColor={spec.color} stopOpacity="0.02" />
              </LinearGradient>
            </Defs>

            {/* Horizontal reference grid */}
            {[0, 0.5, 1].map((f) => {
              const y = PAD_TOP + f * plotH;
              return (
                <Line
                  key={f}
                  x1={PAD_X}
                  y1={y}
                  x2={width - PAD_X}
                  y2={y}
                  stroke={colors.borderSubtle}
                  strokeWidth={1}
                />
              );
            })}

            {/* Zero reference line for acceleration/braking */}
            {spec.zeroLine && (
              <Line
                x1={PAD_X}
                y1={toY(0)}
                x2={width - PAD_X}
                y2={toY(0)}
                stroke={colors.textMuted}
                strokeDasharray="4 4"
                strokeWidth={1}
              />
            )}

            <Path d={areaPath} fill={`url(#grad-${metric})`} />
            <Path
              d={linePath}
              stroke={spec.color}
              strokeWidth={2.2}
              fill="none"
              strokeLinejoin="round"
            />

            {activeIndex !== null && activeVal !== null && (
              <>
                <Line
                  x1={toX(activeIndex)}
                  y1={PAD_TOP}
                  x2={toX(activeIndex)}
                  y2={PAD_TOP + plotH}
                  stroke={colors.text}
                  strokeWidth={1.2}
                  strokeDasharray="3 3"
                />
                <Circle
                  cx={toX(activeIndex)}
                  cy={toY(activeVal)}
                  r={5}
                  fill={spec.color}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                />
              </>
            )}
          </Svg>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.xs,
  },
  title: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  readout: {
    fontSize: 15,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  timeSub: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  statsSub: {
    color: colors.text,
    fontSize: 11,
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  hint: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: 12,
  },
});
