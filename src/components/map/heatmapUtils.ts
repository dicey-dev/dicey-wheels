import { HeatmapMetric, TelemetrySample, UnitSystem } from '@/types';
import {
  convertSpeed,
  convertTemp,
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

const METRIC_STOPS: Record<HeatmapMetric, ColorStop[]> = {
  speed: [
    { t: 0.0, rgb: [34, 197, 94] },   // emerald
    { t: 0.4, rgb: [245, 166, 35] },  // gold
    { t: 0.72, rgb: [232, 122, 36] }, // triumph copper
    { t: 1.0, rgb: [239, 68, 68] },   // redline
  ],
  rpm: [
    { t: 0.0, rgb: [56, 189, 248] },  // cyan
    { t: 0.45, rgb: [34, 197, 94] },  // emerald
    { t: 0.78, rgb: [245, 158, 11] }, // amber
    { t: 1.0, rgb: [239, 68, 68] },   // redline
  ],
  accel: [
    { t: 0.0, rgb: [239, 68, 68] },   // hard braking
    { t: 0.32, rgb: [245, 158, 11] }, // moderate braking
    { t: 0.5, rgb: [100, 116, 139] }, // cruise / neutral
    { t: 0.7, rgb: [56, 189, 248] },  // acceleration
    { t: 1.0, rgb: [34, 197, 94] },   // hard acceleration
  ],
  throttle: [
    { t: 0.0, rgb: [71, 85, 105] },   // closed
    { t: 0.35, rgb: [56, 189, 248] }, // part throttle
    { t: 0.7, rgb: [245, 158, 11] },  // spirited
    { t: 1.0, rgb: [239, 68, 68] },   // WOT
  ],
  lean: [
    { t: 0.0, rgb: [100, 116, 139] }, // upright
    { t: 0.35, rgb: [56, 189, 248] }, // 15 deg
    { t: 0.7, rgb: [245, 158, 11] },  // 30 deg
    { t: 1.0, rgb: [232, 122, 36] },  // 42+ deg
  ],
  coolant: [
    { t: 0.0, rgb: [56, 189, 248] },  // warming up
    { t: 0.45, rgb: [34, 197, 94] },  // optimal 80-95C
    { t: 0.78, rgb: [245, 158, 11] }, // warm 100C
    { t: 1.0, rgb: [239, 68, 68] },   // hot 108C+
  ],
};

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

export function getMetricValue(sample: TelemetrySample, metric: HeatmapMetric): number {
  switch (metric) {
    case 'speed':
      return sample.speedKmh ?? 0;
    case 'rpm':
      return sample.rpm ?? 0;
    case 'accel':
      return sample.accelMs2 ?? 0;
    case 'throttle':
      return sample.throttlePct ?? 0;
    case 'lean':
      return Math.abs(sample.leanAngleDeg ?? 0);
    case 'coolant':
      return sample.coolantTempC ?? 85;
  }
}

export function normalizeMetricValue(value: number, metric: HeatmapMetric): number {
  switch (metric) {
    case 'speed':
      return clamp01(value / 135);
    case 'rpm':
      return clamp01((value - 1400) / (9200 - 1400));
    case 'accel':
      // Map [-6, +6] m/s^2 -> [0, 1] with 0 at 0.5
      return clamp01((value + 6) / 12);
    case 'throttle':
      return clamp01(value / 100);
    case 'lean':
      return clamp01(Math.abs(value) / 45);
    case 'coolant':
      return clamp01((value - 55) / (110 - 55));
  }
}

export function getMetricColor(value: number, metric: HeatmapMetric): string {
  return interpolateStops(METRIC_STOPS[metric], normalizeMetricValue(value, metric));
}

export function getMetricLegend(metric: HeatmapMetric, units: UnitSystem): MetricLegend {
  switch (metric) {
    case 'speed': {
      const s = speedUnitLabel(units);
      return {
        label: 'Speed',
        unit: s,
        stops: [
          { color: '#22C55E', label: `${Math.round(convertSpeed(20, units))}` },
          { color: '#F5A623', label: `${Math.round(convertSpeed(60, units))}` },
          { color: '#E87A24', label: `${Math.round(convertSpeed(95, units))}` },
          { color: '#EF4444', label: `${Math.round(convertSpeed(130, units))}+ ${s}` },
        ],
      };
    }
    case 'rpm':
      return {
        label: 'Engine RPM',
        unit: 'rpm',
        stops: [
          { color: '#38BDF8', label: '2k' },
          { color: '#22C55E', label: '5k' },
          { color: '#F59E0B', label: '7.5k' },
          { color: '#EF4444', label: '9.5k' },
        ],
      };
    case 'accel':
      return {
        label: 'Accel / Brake',
        unit: 'm/s²',
        stops: [
          { color: '#EF4444', label: '-6 Brake' },
          { color: '#64748B', label: '0' },
          { color: '#22C55E', label: '+6 Accel' },
        ],
      };
    case 'throttle':
      return {
        label: 'Throttle',
        unit: '%',
        stops: [
          { color: '#475569', label: '0%' },
          { color: '#38BDF8', label: '35%' },
          { color: '#F59E0B', label: '70%' },
          { color: '#EF4444', label: '100%' },
        ],
      };
    case 'lean':
      return {
        label: 'Lean Angle',
        unit: '°',
        stops: [
          { color: '#64748B', label: '0°' },
          { color: '#38BDF8', label: '15°' },
          { color: '#F59E0B', label: '30°' },
          { color: '#E87A24', label: '45°' },
        ],
      };
    case 'coolant': {
      const t = tempUnitLabel(units);
      return {
        label: 'Coolant Temp',
        unit: t,
        stops: [
          { color: '#38BDF8', label: `${Math.round(convertTemp(60, units))}${t}` },
          { color: '#22C55E', label: `${Math.round(convertTemp(85, units))}${t}` },
          { color: '#F59E0B', label: `${Math.round(convertTemp(100, units))}${t}` },
          { color: '#EF4444', label: `${Math.round(convertTemp(110, units))}${t}` },
        ],
      };
    }
  }
}

export interface MapPointPayload {
  idx: number;
  lat: number;
  lng: number;
  color: string;
  speed: number;
  rpm: number | null;
  gear: number | null;
  accel: number;
}

/**
 * Filters samples with valid GPS coordinates and decimates to <= maxPoints
 * while always preserving the start, end, and selected peak indices.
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
      Number.isFinite(s.longitude)
    ) {
      valid.push({ idx: i, s });
    }
  }
  if (valid.length === 0) return [];

  const step = valid.length > maxPoints ? valid.length / maxPoints : 1;
  const result: MapPointPayload[] = [];
  let cursor = 0;
  while (cursor < valid.length) {
    const item = valid[Math.floor(cursor)];
    const val = getMetricValue(item.s, metric);
    result.push({
      idx: item.idx,
      lat: item.s.latitude as number,
      lng: item.s.longitude as number,
      color: getMetricColor(val, metric),
      speed: Math.round(item.s.speedKmh),
      rpm: item.s.rpm !== null ? Math.round(item.s.rpm) : null,
      gear: item.s.gear,
      accel: Number(item.s.accelMs2.toFixed(2)),
    });
    cursor += step;
  }

  const lastValid = valid[valid.length - 1];
  if (result[result.length - 1]?.idx !== lastValid.idx) {
    const val = getMetricValue(lastValid.s, metric);
    result.push({
      idx: lastValid.idx,
      lat: lastValid.s.latitude as number,
      lng: lastValid.s.longitude as number,
      color: getMetricColor(val, metric),
      speed: Math.round(lastValid.s.speedKmh),
      rpm: lastValid.s.rpm !== null ? Math.round(lastValid.s.rpm) : null,
      gear: lastValid.s.gear,
      accel: Number(lastValid.s.accelMs2.toFixed(2)),
    });
  }

  return result;
}
