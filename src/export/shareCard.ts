import {
  convertDistance,
  convertElevation,
  convertSpeed,
  distanceUnitLabel,
  elevationUnitLabel,
  formatDuration,
  shortDuration,
  speedUnitLabel,
} from '@/config/bikeProfile';
import { getMetricColor, getMetricValue, rideMetricRange } from '@/components/map/heatmapUtils';
import { hasMeasuredObdSpeed, hasValidPosition } from '@/telemetry/rideStats';
import type { RideDetail, TelemetrySample, UnitSystem } from '@/types';

export type ShareCardFormat = 'story_9_16' | 'wide_16_9';
/** Shown to riders as Real Map, Photo and Sticker. */
export type ShareCardStyle = 'obsidian' | 'photo' | 'transparent';
/** Shown to riders as Heat, Emerald and White. */
export type ShareRouteColorMode = 'heatmap' | 'cyan' | 'white';

export interface ShareCardOptions {
  format: ShareCardFormat;
  style: ShareCardStyle;
  routeColorMode: ShareRouteColorMode;
  units: UnitSystem;
  hideTopSpeed: boolean;
  showHeartRate: boolean;
  showDynamics: boolean;
  backgroundPhotoUri?: string | null;
}

export interface ShareRoutePoint {
  /** Aspect-preserving normalized coordinates within [0, 1]. */
  x: number;
  y: number;
  color: string;
  segment: number;
  highlight: boolean;
  /** Where the point really is, so the card can be drawn on a street map. */
  lat?: number;
  lon?: number;
}

export interface ShareMapBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface ShareProfileBar {
  /** Height within the strip, 0 to 1. */
  norm: number;
  color: string;
}

export interface ShareCardStat {
  key: string;
  label: string;
  value: string;
  unit?: string;
  accentColor?: string;
}

export interface ShareCardSpec {
  format: ShareCardFormat;
  style: ShareCardStyle;
  width: number;
  height: number;
  title: string;
  dateLabel: string;
  bikeLabel: string;
  brandLabel: string;
  isSimulated: boolean;
  backgroundPhotoUri: string | null;
  routeAspect: number;
  routePoints: ShareRoutePoint[];
  stats: ShareCardStat[];
  secondaryPills: ShareCardStat[];
  caption: string;
  mapBounds?: ShareMapBounds | null;
  profileBars?: ShareProfileBar[];
  profileLabel?: string;
}

const ROUTE_EMERALD = '#34D399';
const ROUTE_WHITE = '#F8FAFC';
const COLOR_GREEN = '#34D399';
const COLOR_RED = '#EF4444';
const COLOR_HR = '#F43F5E';
/** Bars in the strip under the title: one per kilometre of a 42 km ride. */
export const PROFILE_BAR_COUNT = 42;
const MAX_ROUTE_POINTS = 240;

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatShareDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp));
}

export function buildNormalizedRoute(
  samples: TelemetrySample[],
  colorMode: ShareRouteColorMode,
  hasSpeed: boolean,
  maxPoints = MAX_ROUTE_POINTS
): { points: ShareRoutePoint[]; aspect: number; bounds: ShareMapBounds | null } {
  type PositionedSample = TelemetrySample & { latitude: number; longitude: number };
  const valid = samples.filter((s): s is PositionedSample => hasValidPosition(s));
  if (valid.length === 0) {
    return { points: [], aspect: 1, bounds: null };
  }

  let selected: PositionedSample[];
  if (valid.length <= maxPoints) {
    selected = valid;
  } else {
    const stride = (valid.length - 1) / (maxPoints - 1);
    const keep = new Set<number>([0, valid.length - 1]);
    for (let i = 0; i < maxPoints; i++) {
      keep.add(Math.round(i * stride));
    }
    for (let i = 0; i < valid.length; i++) {
      if (valid[i].isHighlight) keep.add(i);
      if (i > 0 && (valid[i].segmentIndex ?? 0) !== (valid[i - 1].segmentIndex ?? 0)) {
        keep.add(i - 1);
        keep.add(i);
      }
    }
    selected = [...keep].sort((a, b) => a - b).map((idx) => valid[idx]);
  }

  const midLat =
    selected.reduce((sum, s) => sum + s.latitude, 0) / selected.length;
  const cosLat = Math.max(0.1, Math.cos((midLat * Math.PI) / 180));

  const projected = selected.map((s) => ({
    sample: s,
    px: s.longitude * cosLat,
    py: -s.latitude,
  }));

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of projected) {
    if (p.px < minX) minX = p.px;
    if (p.px > maxX) maxX = p.px;
    if (p.py < minY) minY = p.py;
    if (p.py > maxY) maxY = p.py;
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const maxSpan = Math.max(spanX, spanY, 1e-6);
  const padX = (maxSpan - spanX) / 2;
  const padY = (maxSpan - spanY) / 2;
  const aspect = spanY > 1e-6 ? Math.max(0.35, Math.min(2.8, spanX / spanY)) : 1;

  const effectiveMode: ShareRouteColorMode =
    colorMode === 'heatmap' && !hasSpeed ? 'cyan' : colorMode;

  const points: ShareRoutePoint[] = projected.map(({ sample, px, py }) => {
    let color = ROUTE_EMERALD;
    if (effectiveMode === 'white') {
      color = ROUTE_WHITE;
    } else if (effectiveMode === 'heatmap') {
      const speed = getMetricValue(sample, 'speed');
      color = speed !== null ? getMetricColor(speed, 'speed') : ROUTE_EMERALD;
    }
    return {
      x: (px - minX + padX) / maxSpan,
      y: (py - minY + padY) / maxSpan,
      color,
      segment: sample.segmentIndex ?? 0,
      highlight: sample.isHighlight === true,
      // Five decimals is about a metre; more would only make the payload longer.
      lat: Number(sample.latitude.toFixed(5)),
      lon: Number(sample.longitude.toFixed(5)),
    };
  });

  const lats = points.map((p) => p.lat!);
  const lons = points.map((p) => p.lon!);
  const bounds: ShareMapBounds = {
    minLat: Math.min(...lats), maxLat: Math.max(...lats), minLon: Math.min(...lons), maxLon: Math.max(...lons),
  };
  return { points, aspect, bounds };
}

/**
 * The ride as a strip of bars, each an equal share of its distance. Shows pace, or the climb when the
 * rider hides their speed or the bike never reported one. Empty when the ride recorded neither.
 */
export function buildProfileBars(
  samples: TelemetrySample[],
  colorMode: ShareRouteColorMode,
  showPace: boolean,
  count = PROFILE_BAR_COUNT
): { bars: ShareProfileBar[]; label?: string } {
  const metric = showPace ? 'speed' : 'elevation';
  const readings = samples.flatMap((sample) => {
    const value = getMetricValue(sample, metric);
    return value === null ? [] : [{ value, km: sample.distanceKm, ms: sample.elapsedMs }];
  });
  if (readings.length < 2) return { bars: [] };
  const first = readings[0];
  const last = readings[readings.length - 1];
  // Without any distance, time still tells the story in order.
  const byDistance = last.km > first.km;
  const at = (reading: (typeof readings)[number]) => (byDistance ? reading.km : reading.ms);
  const span = at(last) - at(first);
  if (span <= 0) return { bars: [] };

  const sums = new Array<number>(count).fill(0);
  const counts = new Array<number>(count).fill(0);
  for (const reading of readings) {
    const slot = Math.max(0, Math.min(count - 1, Math.floor(((at(reading) - at(first)) / span) * count)));
    sums[slot] += reading.value;
    counts[slot]++;
  }
  // A short ride can leave a slice without a sample; it holds the last reading rather than dropping to zero.
  const values: number[] = [];
  for (let i = 0; i < count; i++) values.push(counts[i] ? sums[i] / counts[i] : values[i - 1] ?? first.value);

  const high = Math.max(...values);
  const low = showPace ? 0 : Math.min(...values);
  // Gentle terrain stays gentle: under 40 m of climb never fills the strip.
  const reach = showPace ? Math.max(high, 1) : Math.max(high - low, 40);
  const range = rideMetricRange(samples, metric);
  return {
    bars: values.map((value) => ({
      norm: Math.max(0, Math.min(1, (value - low) / reach)),
      color: colorMode === 'white' ? ROUTE_WHITE
        : colorMode === 'cyan' ? ROUTE_EMERALD : getMetricColor(value, metric, range),
    })),
    label: showPace ? 'PACE PROFILE' : 'ELEVATION PROFILE',
  };
}

export function buildShareCaption(
  ride: RideDetail,
  options: Pick<ShareCardOptions, 'units' | 'hideTopSpeed' | 'showHeartRate'>
): string {
  const { stats } = ride;
  const { units, hideTopSpeed, showHeartRate } = options;
  const hasSpeed = hasMeasuredObdSpeed(stats);

  const parts: string[] = [
    `${convertDistance(stats.distanceKm, units).toFixed(1)} ${distanceUnitLabel(units)}`,
    formatDuration(stats.durationMs),
  ];

  if (hasSpeed) {
    if (!hideTopSpeed) {
      parts.push(`${Math.round(convertSpeed(stats.topSpeedKmh, units))} ${speedUnitLabel(units)} top`);
    } else {
      parts.push(`${Math.round(convertSpeed(stats.avgSpeedKmh, units))} ${speedUnitLabel(units)} avg`);
    }
  } else if (stats.minAltitudeM !== null && stats.elevationGainM >= 10) {
    parts.push(`+${Math.round(convertElevation(stats.elevationGainM, units))} ${elevationUnitLabel(units)} elev`);
  }

  if (showHeartRate && stats.maxHeartRateBpm != null) {
    parts.push(`${Math.round(stats.maxHeartRateBpm)} bpm max`);
  }

  const bikeSuffix = ride.bikeName ? ` on ${ride.bikeName}` : '';
  return `${ride.title} — ${parts.join(' · ')}${bikeSuffix} #DiceyWheels`;
}

export function buildShareCardSpec(
  ride: RideDetail,
  options: ShareCardOptions
): ShareCardSpec {
  const { stats } = ride;
  const { format, style, routeColorMode, units, hideTopSpeed, showHeartRate, showDynamics } = options;
  const hasSpeed = hasMeasuredObdSpeed(stats);

  const width = format === 'story_9_16' ? 1080 : 1200;
  const height = format === 'story_9_16' ? 1920 : 675;

  const { points: routePoints, aspect: routeAspect, bounds: mapBounds } = buildNormalizedRoute(
    ride.samples,
    routeColorMode,
    hasSpeed
  );

  const profile = buildProfileBars(ride.samples, routeColorMode, hasSpeed && !hideTopSpeed);

  const primaryStats: ShareCardStat[] = [
    {
      key: 'distance',
      label: 'DISTANCE',
      value: convertDistance(stats.distanceKm, units).toFixed(1),
      unit: distanceUnitLabel(units),
    },
    {
      key: 'duration',
      label: 'TIME',
      value: shortDuration(stats.durationMs),
    },
  ];

  if (hasSpeed && !hideTopSpeed) {
    primaryStats.push({
      key: 'topSpeed',
      label: 'TOP SPEED',
      value: Math.round(convertSpeed(stats.topSpeedKmh, units)).toString(),
      unit: speedUnitLabel(units),
    });
  }

  if (hasSpeed) {
    primaryStats.push({
      key: 'avgSpeed',
      label: 'AVG SPEED',
      value: Math.round(convertSpeed(stats.avgSpeedKmh, units)).toString(),
      unit: speedUnitLabel(units),
    });
  }

  if (stats.minAltitudeM !== null && stats.elevationGainM >= 5 && primaryStats.length < 4) {
    primaryStats.push({
      key: 'elevGain',
      label: 'ELEV GAIN',
      value: `+${Math.round(convertElevation(stats.elevationGainM, units))}`,
      unit: elevationUnitLabel(units),
    });
  }

  if (showHeartRate && stats.maxHeartRateBpm != null && primaryStats.length < 4) {
    primaryStats.push({
      key: 'maxHr',
      label: 'MAX HR',
      value: Math.round(stats.maxHeartRateBpm).toString(),
      unit: 'bpm',
      accentColor: COLOR_HR,
    });
  }

  const secondaryPills: ShareCardStat[] = [];
  if (hasSpeed && showDynamics) {
    if (stats.maxAccelG > 0.01) {
      secondaryPills.push({
        key: 'accel',
        label: 'ACCEL',
        value: `+${stats.maxAccelG.toFixed(2)}`,
        unit: 'G',
        accentColor: COLOR_GREEN,
      });
    }
    if (stats.maxDecelG > 0.01) {
      secondaryPills.push({
        key: 'brake',
        label: 'BRAKE',
        value: `-${stats.maxDecelG.toFixed(2)}`,
        unit: 'G',
        accentColor: COLOR_RED,
      });
    }
  }

  if (showHeartRate && stats.avgHeartRateBpm != null) {
    secondaryPills.push({
      key: 'hr',
      label: 'HR AVG / MAX',
      value: `${Math.round(stats.avgHeartRateBpm)} / ${Math.round(stats.maxHeartRateBpm ?? stats.avgHeartRateBpm)}`,
      unit: 'bpm',
      accentColor: COLOR_HR,
    });
  }

  if (stats.minAltitudeM !== null && stats.elevationGainM >= 5 && !primaryStats.some((s) => s.key === 'elevGain')) {
    secondaryPills.push({
      key: 'elev',
      label: 'ELEV',
      value: `+${Math.round(convertElevation(stats.elevationGainM, units))}`,
      unit: elevationUnitLabel(units),
    });
  }

  return {
    format,
    style,
    width,
    height,
    title: ride.title.trim() || 'Motorcycle Ride',
    dateLabel: formatShareDate(ride.startedAt),
    bikeLabel: ride.bikeName || 'Motorcycle',
    brandLabel: 'DICEY WHEELS',
    isSimulated: Boolean(ride.isSample || ride.isDemo),
    backgroundPhotoUri: style === 'photo' ? options.backgroundPhotoUri ?? null : null,
    routeAspect,
    routePoints,
    stats: primaryStats,
    secondaryPills: secondaryPills.slice(0, 3),
    caption: buildShareCaption(ride, { units, hideTopSpeed, showHeartRate }),
    mapBounds,
    profileBars: profile.bars,
    profileLabel: profile.label,
  };
}
