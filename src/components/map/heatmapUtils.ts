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

/** Muted slate used on route segments where the selected sensor had no valid reading. */
export const MISSING_DATA_COLOR = '#475569';

const OBSIDIAN_ICE_RAMP: ColorStop[] = [
  { t: 0.0, rgb: [14, 165, 233] },  // #0EA5E9
  { t: 0.35, rgb: [56, 189, 248] }, // #38BDF8
  { t: 0.7, rgb: [129, 140, 248] }, // #818CF8
  { t: 1.0, rgb: [232, 121, 249] }, // #E879F9
];

const METRIC_STOPS: Record<HeatmapMetric, ColorStop[]> = {
  speed: OBSIDIAN_ICE_RAMP,
  rpm: OBSIDIAN_ICE_RAMP,
  accel: [
    { t: 0.0, rgb: [244, 63, 94] },   // #F43F5E hard braking
    { t: 0.32, rgb: [250, 204, 21] }, // #FACC15 light braking
    { t: 0.5, rgb: [100, 116, 139] }, // neutral coast
    { t: 0.72, rgb: [56, 189, 248] }, // #38BDF8 accel
    { t: 1.0, rgb: [34, 197, 94] },   // #22C55E hard accel
  ],
  throttle: OBSIDIAN_ICE_RAMP,
  coolant: [
    { t: 0.0, rgb: [56, 189, 248] },  // warming up
    { t: 0.45, rgb: [34, 197, 94] },  // optimal 80-96C
    { t: 0.78, rgb: [250, 204, 21] }, // warm 100C
    { t: 1.0, rgb: [244, 63, 94] },   // hot 108C+
  ],
  hr: [
    { t: 0.0, rgb: [125, 211, 252] }, // Z1 calm
    { t: 0.35, rgb: [253, 164, 175] }, // Z2-Z3
    { t: 0.7, rgb: [251, 113, 133] }, // #FB7185 Z4
    { t: 1.0, rgb: [232, 121, 249] }, // #E879F9 peak HR
  ],
  hrv: [
    { t: 0.0, rgb: [244, 63, 94] },   // short RR (high load/stress)
    { t: 0.45, rgb: [129, 140, 248] }, // mid RR
    { t: 1.0, rgb: [56, 189, 248] },  // long RR (relaxed)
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

export function normalizeMetricValue(value: number, metric: HeatmapMetric): number {
  switch (metric) {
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

export function getMetricColor(value: number | null, metric: HeatmapMetric): string {
  if (value === null || !Number.isFinite(value)) return MISSING_DATA_COLOR;
  return interpolateStops(METRIC_STOPS[metric], normalizeMetricValue(value, metric));
}

export function getMetricLegend(metric: HeatmapMetric, units: UnitSystem): MetricLegend {
  switch (metric) {
    case 'speed': {
      const s = speedUnitLabel(units);
      return {
        label: 'Bike Speed',
        unit: s,
        stops: [
          { color: '#0EA5E9', label: `${Math.round(convertSpeed(20, units))}` },
          { color: '#38BDF8', label: `${Math.round(convertSpeed(60, units))}` },
          { color: '#818CF8', label: `${Math.round(convertSpeed(95, units))}` },
          { color: '#E879F9', label: `${Math.round(convertSpeed(130, units))}+ ${s}` },
        ],
      };
    }
    case 'rpm':
      return {
        label: 'Engine RPM',
        unit: 'rpm',
        stops: [
          { color: '#0EA5E9', label: '2k' },
          { color: '#38BDF8', label: '5k' },
          { color: '#818CF8', label: '7.5k' },
          { color: '#E879F9', label: '9.5k' },
        ],
      };
    case 'accel':
      return {
        label: 'Accel / Brake',
        unit: 'm/s²',
        stops: [
          { color: '#F43F5E', label: '-6 Brake' },
          { color: '#64748B', label: '0' },
          { color: '#22C55E', label: '+6 Accel' },
        ],
      };
    case 'throttle':
      return {
        label: 'Throttle',
        unit: '%',
        stops: [
          { color: '#0EA5E9', label: '0%' },
          { color: '#38BDF8', label: '35%' },
          { color: '#818CF8', label: '70%' },
          { color: '#E879F9', label: '100%' },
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
          { color: '#FACC15', label: `${Math.round(convertTemp(100, units))}${t}` },
          { color: '#F43F5E', label: `${Math.round(convertTemp(110, units))}${t}` },
        ],
      };
    }
    case 'hr':
      return {
        label: 'Heart Rate',
        unit: 'bpm',
        stops: [
          { color: '#7DD3FC', label: '80' },
          { color: '#FDA4AF', label: '115' },
          { color: '#FB7185', label: '145' },
          { color: '#E879F9', label: '175 bpm' },
        ],
      };
    case 'hrv':
      return {
        label: 'HRV (RR)',
        unit: 'ms',
        stops: [
          { color: '#F43F5E', label: '350' },
          { color: '#818CF8', label: '620' },
          { color: '#38BDF8', label: '950 ms' },
        ],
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

  return [...keepIndices]
    .sort((a, b) => a - b)
    .map((vi) => {
      const item = valid[vi];
      const val = getMetricValue(item.s, metric);
      return {
        idx: item.idx,
        lat: item.s.latitude as number,
        lng: item.s.longitude as number,
        color: getMetricColor(val, metric),
        segment: item.s.segmentIndex ?? 0,
        ...(item.s.isHighlight ? { highlight: true } : {}),
      };
    });
}
