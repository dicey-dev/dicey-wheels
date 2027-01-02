import { HeatmapMetric, TelemetrySample, UnitSystem } from '@/types';
import {
  convertElevation,
  convertSpeed,
  convertTemp,
  elevationUnitLabel,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';

export interface ColorStop {
  t: number; // 0..1
  rgb: [number, number, number];
}

export interface MetricLegend {
  label: string;
  unit: string;
  stops: Array<{ color: string; label: string }>;
}

/** Muted slate used on route segments where the selected sensor had no valid reading. */
export const MISSING_DATA_COLOR = '#475569';

/** Low to high: emerald, warm gold, crimson. */
const HEAT_RAMP: ColorStop[] = [
  { t: 0.0, rgb: [52, 211, 153] },  // #34D399
  { t: 0.55, rgb: [245, 158, 11] }, // #F59E0B
  { t: 1.0, rgb: [239, 68, 68] },   // #EF4444
];

const METRIC_STOPS: Record<HeatmapMetric, ColorStop[]> = {
  speed: HEAT_RAMP,
  rpm: HEAT_RAMP,
  accel: [
    { t: 0.0, rgb: [239, 68, 68] },   // hard braking
    { t: 0.32, rgb: [245, 158, 11] }, // light braking
    { t: 0.5, rgb: [100, 116, 139] }, // neutral coast
    { t: 1.0, rgb: [52, 211, 153] },  // hard accel
  ],
  throttle: HEAT_RAMP,
  coolant: [
    { t: 0.0, rgb: [165, 172, 184] }, // warming up
    { t: 0.45, rgb: [52, 211, 153] }, // optimal 80-96C
    { t: 0.78, rgb: [249, 115, 22] }, // warm 100C
    { t: 1.0, rgb: [239, 68, 68] },   // hot 108C+
  ],
  elevation: HEAT_RAMP,
  hr: [
    { t: 0.0, rgb: [165, 172, 184] }, // Z1 calm
    { t: 0.5, rgb: [251, 113, 133] }, // Z3
    { t: 1.0, rgb: [244, 63, 94] },   // #F43F5E peak HR
  ],
  hrv: [
    { t: 0.0, rgb: [244, 63, 94] },   // short RR (high load/stress)
    { t: 1.0, rgb: [165, 172, 184] }, // long RR (relaxed)
  ],
};

/** Observed low and high of a metric that has no fixed scale of its own. */
export interface MetricRange {
  min: number;
  max: number;
}

/** Elevation only means something against the rest of the ride, so its colours use the ride's own range. */
export function rideMetricRange(samples: TelemetrySample[], metric: HeatmapMetric): MetricRange | undefined {
  if (metric !== 'elevation') return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const sample of samples) {
    const value = getMetricValue(sample, metric);
    if (value === null) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === Infinity ? undefined : { min, max };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.round(Math.max(0, Math.min(255, n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function interpolateStops(stops: ColorStop[], tRaw: number): string {
  const t = clamp01(tRaw);
  if (t <= stops[0].t) {
    return rgbToHex(...stops[0].rgb);
  }
  const last = stops[stops.length - 1];
  if (t >= last.t) {
    return rgbToHex(...last.rgb);
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a.t && t <= b.t) {
      const local = (t - a.t) / Math.max(1e-6, b.t - a.t);
      const r = a.rgb[0] + (b.rgb[0] - a.rgb[0]) * local;
      const g = a.rgb[1] + (b.rgb[1] - a.rgb[1]) * local;
      const bl = a.rgb[2] + (b.rgb[2] - a.rgb[2]) * local;
      return rgbToHex(r, g, bl);
    }
  }
  return rgbToHex(...last.rgb);
}

/** Returns direct measured value for the metric, or null when unmeasured (never fabricates fallbacks). */
export function getMetricValue(
  sample: TelemetrySample,
  metric: HeatmapMetric
): number | null {
  switch (metric) {
    case 'speed':
      if (sample.obdSpeedKmh === null || !Number.isFinite(sample.obdSpeedKmh)) return null;
      return Number.isFinite(sample.speedKmh) ? sample.speedKmh : sample.obdSpeedKmh;
    case 'rpm':
      return sample.rpm !== null && Number.isFinite(sample.rpm) ? sample.rpm : null;
    case 'accel':
      if (sample.obdSpeedKmh === null || !Number.isFinite(sample.obdSpeedKmh)) return null;
      return Number.isFinite(sample.accelMs2) ? sample.accelMs2 : null;
    case 'throttle':
      return sample.throttlePct !== null && Number.isFinite(sample.throttlePct)
        ? sample.throttlePct
        : null;
    case 'coolant':
      return sample.coolantTempC !== null && Number.isFinite(sample.coolantTempC)
        ? sample.coolantTempC
        : null;
    case 'elevation':
      return sample.altitudeM !== null && Number.isFinite(sample.altitudeM) ? sample.altitudeM : null;
    case 'hr':
      return sample.heartRateBpm !== null &&
        sample.heartRateBpm !== undefined &&
        Number.isFinite(sample.heartRateBpm)
        ? sample.heartRateBpm
        : null;
    case 'hrv': {
      const rr =
        sample.hrvRrMs ??
        (sample.rrIntervalsMs && sample.rrIntervalsMs.length > 0
          ? sample.rrIntervalsMs[sample.rrIntervalsMs.length - 1]
          : null);
      return rr !== null && Number.isFinite(rr) ? rr : null;
    }
  }
}

export function normalizeMetricValue(value: number, metric: HeatmapMetric, range?: MetricRange): number {
  if (range) {
    // A nearly flat ride stays one calm colour instead of turning sensor noise into peaks.
    return clamp01((value - range.min) / Math.max(40, range.max - range.min));
  }
  switch (metric) {
    case 'elevation':
      return clamp01(value / 2000);
    case 'speed':
      return clamp01(value / 135);
    case 'rpm':
      return clamp01((value - 1400) / (9200 - 1400));
    case 'accel':
      return clamp01((value + 6) / 12);
    case 'throttle':
      return clamp01(value / 100);
    case 'coolant':
      return clamp01((value - 55) / (110 - 55));
    case 'hr':
      return clamp01((value - 75) / (175 - 75));
    case 'hrv':
      return clamp01((value - 350) / (950 - 350));
  }
}

export function getMetricColor(value: number | null, metric: HeatmapMetric, range?: MetricRange): string {
  if (value === null || !Number.isFinite(value)) return MISSING_DATA_COLOR;
  return interpolateStops(METRIC_STOPS[metric], normalizeMetricValue(value, metric, range));
}

export function getMetricLegend(metric: HeatmapMetric, units: UnitSystem, range?: MetricRange): MetricLegend {
  const stop = (value: number, label: string) => ({ color: getMetricColor(value, metric, range), label });
  switch (metric) {
    case 'speed': {
      const unit = speedUnitLabel(units);
      const shown = (kmh: number) => `${Math.round(convertSpeed(kmh, units))}`;
      return {
        label: 'Bike Speed', unit,
        stops: [stop(0, '0'), stop(60, shown(60)), stop(95, shown(95)), stop(135, `${shown(130)}+ ${unit}`)],
      };
    }
    case 'rpm':
      return {
        label: 'Engine RPM', unit: 'rpm',
        stops: [stop(2000, '2k'), stop(5000, '5k'), stop(7500, '7.5k'), stop(9500, '9.5k')],
      };
    case 'accel':
      return {
        label: 'Accel / Brake', unit: 'm/s²',
        stops: [stop(-6, '-6 Brake'), stop(0, '0'), stop(6, '+6 Accel')],
      };
    case 'throttle':
      return {
        label: 'Throttle', unit: '%',
        stops: [stop(0, '0%'), stop(35, '35%'), stop(70, '70%'), stop(100, '100%')],
      };
    case 'coolant': {
      const unit = tempUnitLabel(units);
      return {
        label: 'Coolant Temp', unit,
        stops: [60, 85, 100, 110].map((c) => stop(c, `${Math.round(convertTemp(c, units))}${unit}`)),
      };
    }
    case 'elevation': {
      const unit = elevationUnitLabel(units);
      const { min, max } = range ?? { min: 0, max: 2000 };
      return {
        label: 'Elevation', unit,
        stops: [min, (min + max) / 2, max].map((m, i) =>
          stop(m, `${Math.round(convertElevation(m, units))}${i === 2 ? ` ${unit}` : ''}`)),
      };
    }
    case 'hr':
      return {
        label: 'Heart Rate', unit: 'bpm',
        stops: [stop(80, '80'), stop(115, '115'), stop(145, '145'), stop(175, '175 bpm')],
      };
    case 'hrv':
      return {
        label: 'HRV (RR)', unit: 'ms',
        stops: [stop(350, '350'), stop(620, '620'), stop(950, '950 ms')],
      };
  }
}

export interface MapPointPayload {
  idx: number;
  lat: number;
  lng: number;
  color: string;
  segment: number;
  highlight?: boolean;
}

/**
 * Filters samples with valid GPS coordinates and decimates to <= maxPoints
 * while preserving segment boundaries, start, end, and highlights.
 */
export function buildMapPoints(
  samples: TelemetrySample[],
  metric: HeatmapMetric,
  maxPoints = 700
): MapPointPayload[] {
  const valid: Array<{ idx: number; s: TelemetrySample }> = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (
      s.latitude !== null &&
      s.longitude !== null &&
      Number.isFinite(s.latitude) &&
      Number.isFinite(s.longitude) &&
      !(s.latitude === 0 && s.longitude === 0)
    ) {
      valid.push({ idx: i, s });
    }
  }
  if (valid.length === 0) return [];

  const step = valid.length > maxPoints ? valid.length / maxPoints : 1;
  const keepIndices = new Set<number>([0, valid.length - 1]);
  for (let c = 0; c < valid.length; c += step) {
    keepIndices.add(Math.floor(c));
  }
  for (let i = 0; i < valid.length; i++) {
    if (valid[i].s.isHighlight) keepIndices.add(i);
    if (
      i > 0 &&
      (valid[i].s.segmentIndex ?? 0) !== (valid[i - 1].s.segmentIndex ?? 0)
    ) {
      keepIndices.add(i - 1);
      keepIndices.add(i);
    }
  }

  const range = rideMetricRange(samples, metric);
  return [...keepIndices]
    .sort((a, b) => a - b)
    .map((vi) => {
      const item = valid[vi];
      const val = getMetricValue(item.s, metric);
      return {
        idx: item.idx,
        lat: item.s.latitude as number,
        lng: item.s.longitude as number,
        color: getMetricColor(val, metric, range),
        segment: item.s.segmentIndex ?? 0,
        ...(item.s.isHighlight ? { highlight: true } : {}),
      };
    });
}
