import {
  convertElevation, convertSpeed, convertTemp, elevationUnitLabel, formatDuration, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { getMetricColor, getMetricValue, type MetricRange } from '@/components/map/heatmapUtils';
import { estimateGear } from '@/telemetry/gearEstimator';
import type { BikeProfile, HeatmapMetric, RideStats, TelemetrySample, UnitSystem } from '@/types';
import { timeWeightedAverage, type ChartScale, type ScaleOptions } from './chartMath';

/** What the ride analysis can show, in switcher order. The same choice drives map and chart. */
export type RideMetric = Exclude<HeatmapMetric, 'hrv'>;

export const RIDE_METRICS: ReadonlyArray<{ value: RideMetric; label: string }> = [
  { value: 'speed', label: 'Speed' },
  { value: 'rpm', label: 'RPM' },
  { value: 'hr', label: 'Heart' },
  { value: 'accel', label: 'Accel' },
  { value: 'elevation', label: 'Elev' },
  { value: 'throttle', label: 'Throttle' },
  { value: 'coolant', label: 'Coolant' },
];

export interface MetricSpec {
  metric: RideMetric;
  name: string;
  unit: string;
  scale: ScaleOptions;
  /** Metric units to the rider's units. Always linear. */
  convert: (raw: number) => number;
  /** A value with the precision it deserves, without its unit. */
  format: (shown: number) => string;
  /** The same on the axis, where space is short. */
  tick: (shown: number) => string;
}

const same = (raw: number) => raw;
const whole = (shown: number) => String(Math.round(shown) || 0);
const grouped = (shown: number) => Math.round(shown).toLocaleString('en-US');
const signed = (shown: number) => {
  const text = Math.abs(shown).toFixed(1);
  return text === '0.0' ? '0' : `${shown > 0 ? '+' : '−'}${text}`;
};

export function metricSpec(metric: RideMetric, units: UnitSystem): MetricSpec {
  switch (metric) {
    case 'speed':
      return {
        metric, name: 'Speed', unit: speedUnitLabel(units), scale: { fromZero: true, minSpan: 20 },
        convert: (kmh) => convertSpeed(kmh, units), format: whole, tick: whole,
      };
    case 'rpm':
      return {
        metric, name: 'RPM', unit: 'rpm', scale: { fromZero: true, minSpan: 2000 }, convert: same, format: grouped,
        tick: (rpm) => (rpm === 0 ? '0' : `${Number((rpm / 1000).toFixed(1))}k`),
      };
    case 'hr':
      return { metric, name: 'Heart rate', unit: 'bpm', scale: { minSpan: 40 }, convert: same, format: whole, tick: whole };
    case 'accel':
      return {
        metric, name: 'Acceleration', unit: 'm/s²', scale: { signed: true, minSpan: 3 }, convert: same, format: signed,
        tick: signed,
      };
    case 'throttle':
      return {
        metric, name: 'Throttle', unit: '%', scale: { fromZero: true, minSpan: 100 }, convert: same, format: whole,
        tick: whole,
      };
    case 'elevation':
      return {
        metric, name: 'Elevation', unit: elevationUnitLabel(units), scale: { minSpan: 40 },
        convert: (m) => convertElevation(m, units), format: grouped, tick: grouped,
      };
    case 'coolant':
      return {
        metric, name: 'Coolant', unit: tempUnitLabel(units), scale: { minSpan: 20 },
        convert: (c) => convertTemp(c, units), format: whole, tick: whole,
      };
  }
}

/**
 * Ride average in the rider's units. Uses the saved ride figure where there is one, so the chart,
 * the stats and the share card can never disagree. Signed acceleration has none: it evens out to zero.
 */
export function metricAverage(
  spec: MetricSpec, stats: RideStats, samples: ReadonlyArray<TelemetrySample>, shown: ReadonlyArray<number | null>
): number | null {
  if (spec.metric === 'accel' || !shown.some((value) => value !== null)) return null;
  const saved = spec.metric === 'speed' ? stats.avgSpeedKmh
    : spec.metric === 'rpm' ? stats.avgRpm
      : spec.metric === 'hr' ? stats.avgHeartRateBpm : null;
  return saved != null ? spec.convert(saved) : timeWeightedAverage(samples, shown);
}

/** Colour stops down the plot, from the same ramp that paints the route on the map. */
export function curveGradient(
  spec: MetricSpec, { low, high }: ChartScale, range?: MetricRange, steps = 8
): Array<{ offset: number; color: string }> {
  const origin = spec.convert(0);
  const rate = spec.convert(1) - origin;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const offset = i / steps;
    return { offset, color: getMetricColor((high - offset * (high - low) - origin) / rate, spec.metric, range) };
  });
}

const ORDINALS = ['N', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];

/** Everything recorded at one moment: `00:34 · 86 km/h · 6,500 rpm · ♥ 142 · 4th`. Missing readings are left out. */
export function momentReadout(
  sample: TelemetrySample, metric: RideMetric, units: UnitSystem, profile: BikeProfile
): string[] {
  const parts = [formatDuration(sample.elapsedMs)];
  const add = (key: RideMetric, prefix = '', withUnit = true) => {
    const raw = getMetricValue(sample, key);
    if (raw === null) return;
    const spec = metricSpec(key, units);
    parts.push(`${prefix}${spec.format(spec.convert(raw))}${withUnit ? ` ${spec.unit}` : ''}`);
  };
  add('speed');
  // The line holds one more engine figure; it is whichever the chart is about.
  add(metric === 'speed' || metric === 'hr' ? 'rpm' : metric);
  add('hr', '♥ ', false);
  const gear = estimateGear(getMetricValue(sample, 'speed'), sample.rpm, profile);
  if (gear !== null) parts.push(ORDINALS[gear] ?? `${gear}th`);
  return parts;
}
