import type { PeakEvent, RideStats, TelemetrySample } from '@/types';
import { GRAVITY_MS2 } from '@/config/bikeProfile';
import { computeElevationGainLoss, detectBestSprints } from './kinematics';
import { isRrInterval, isHeartRate } from './watchMetrics';

export const MOVING_SPEED_KMH = 1;

/** Stored with the summary JSON so an unfinished pause also survives a normal save. */
export interface RidePause {
  reason: 'manual' | 'auto';
  startedAt: number;
  elapsedMs: number;
  resumedAt: number | null;
  stayedPausedAt?: number;
}

export type RecordedStats = RideStats & { estimatedCalories: null; pauseEvents?: RidePause[] };

/** Sample columns that originate from an ECU parameter (or the adapter's voltage reading). */
const OBD_FIELDS = [
  'rpm',
  'obdSpeedKmh',
  'throttlePct',
  'engineLoadPct',
  'coolantTempC',
  'intakeTempC',
  'oilTempC',
  'batteryVoltage',
  'mapKpa',
  'timingAdvanceDeg',
  'fuelLevelPct',
  'fuelRateLph',
] as const satisfies ReadonlyArray<keyof TelemetrySample>;

export function hasValidPosition(
  sample: Pick<TelemetrySample, 'latitude' | 'longitude'>
): sample is { latitude: number; longitude: number } {
  const { latitude, longitude } = sample;
  return (
    latitude !== null &&
    longitude !== null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    // (0, 0) is what receivers emit before they have a fix.
    !(latitude === 0 && longitude === 0)
  );
}

export function hasMeasuredObdSpeed(stats: RideStats): boolean {
  if (stats.hasObdSpeed !== undefined) return stats.hasObdSpeed;
  return Boolean(stats.hasObdData && (stats.topSpeedEvent !== null || stats.topSpeedKmh > 0));
}

export function createEmptyRideStats(): RecordedStats {
  return {
    distanceKm: 0,
    durationMs: 0,
    movingTimeMs: 0,
    avgSpeedKmh: 0,
    movingAvgSpeedKmh: 0,
    topSpeedKmh: 0,
    topSpeedEvent: null,
    maxAccelMs2: 0,
    maxAccelG: 0,
    maxAccelEvent: null,
    maxDecelMs2: 0,
    maxDecelG: 0,
    maxDecelEvent: null,
    maxRpm: null,
    avgRpm: null,
    maxThrottlePct: null,
    avgEngineLoadPct: null,
    maxCoolantTempC: null,
    maxOilTempC: null,
    minBatteryVoltage: null,
    maxBatteryVoltage: null,
    maxLeanLeftDeg: 0,
    maxLeanRightDeg: 0,
    elevationGainM: 0,
    elevationLossM: 0,
    minAltitudeM: null,
    maxAltitudeM: null,
    bestZeroToSixtySec: null,
    bestZeroToHundredSec: null,
    sampleCount: 0,
    hasObdData: false,
    discoveredPidCount: 0,
    avgHeartRateBpm: null,
    maxHeartRateBpm: null,
    maxHrEvent: null,
    avgRrMs: null,
    minRrMs: null,
    maxRrMs: null,
    hasRrData: false,
    estimatedCalories: null,
    caloriesKcal: null,
    highlightCount: 0,
  };
}

/** Min / max / mean of a nullable numeric column. */
class Aggregate {
  min: number | null = null;
  max: number | null = null;
  private sum = 0;
  private count = 0;

  add(value: number | null): void {
    if (value === null || !Number.isFinite(value)) return;
    this.min = this.min === null ? value : Math.min(this.min, value);
    this.max = this.max === null ? value : Math.max(this.max, value);
    this.sum += value;
    this.count += 1;
  }

  get mean(): number | null {
    return this.count > 0 ? this.sum / this.count : null;
  }
}

function toPeakEvent(sample: TelemetrySample, value: number): PeakEvent {
  return {
    value,
    timestamp: sample.timestamp,
    elapsedMs: sample.elapsedMs,
    latitude: sample.latitude,
    longitude: sample.longitude,
    speedKmh: sample.speedKmh,
    rpm: sample.rpm,
    gear: null,
  };
}

export function computeRideStats(
  samples: TelemetrySample[],
  { activeDurationMs = 0, pauseEvents = [] }: { activeDurationMs?: number; pauseEvents?: RidePause[] } = {}
): RecordedStats {
  const stats = createEmptyRideStats();
  stats.durationMs = activeDurationMs;
  if (pauseEvents.length) stats.pauseEvents = pauseEvents.map(event => ({ ...event }));
  if (samples.length === 0) return stats;

  const rr = new Aggregate();
  const heartRate = new Aggregate();
  let highlights = 0;
  const rpm = new Aggregate();
  const throttle = new Aggregate();
  const load = new Aggregate();
  const coolant = new Aggregate();
  const oil = new Aggregate();
  const battery = new Aggregate();
  const altitude = new Aggregate();
  const seenParameters = new Set<string>();

  let elapsed = 0;
  let wasMoving = false;
  let segment = 0;
  for (const sample of samples) {
    // A disconnect can fall between two heartbeats. Attribute the remaining fraction
    // of the old segment to its last measured speed, never to the speed after resume.
    const newSegment = (sample.segmentIndex ?? 0) !== segment;
    if (newSegment) {
      const pausedAt = pauseEvents[segment]?.elapsedMs ?? elapsed;
      if (wasMoving) stats.movingTimeMs += Math.max(0, pausedAt - elapsed);
      segment = sample.segmentIndex ?? 0;
      elapsed = pauseEvents[segment - 1]?.elapsedMs ?? pausedAt;
    }
    wasMoving = sample.obdSpeedKmh !== null && sample.speedKmh >= MOVING_SPEED_KMH;
    if (wasMoving) {
      stats.movingTimeMs += Math.max(0, sample.elapsedMs - elapsed);
    }
    elapsed = sample.elapsedMs;

    if (sample.obdSpeedKmh !== null && sample.speedKmh > stats.topSpeedKmh) {
      stats.topSpeedKmh = sample.speedKmh;
      stats.topSpeedEvent = toPeakEvent(sample, sample.speedKmh);
    }
    if (!newSegment && sample.obdSpeedKmh !== null && sample.accelMs2 > stats.maxAccelMs2) {
      stats.maxAccelMs2 = sample.accelMs2;
      stats.maxAccelEvent = toPeakEvent(sample, sample.accelMs2);
    }
    if (!newSegment && sample.obdSpeedKmh !== null && -sample.accelMs2 > stats.maxDecelMs2) {
      stats.maxDecelMs2 = -sample.accelMs2;
      stats.maxDecelEvent = toPeakEvent(sample, -sample.accelMs2);
    }
    if (isHeartRate(sample.heartRateBpm)) {
      if (heartRate.max === null || sample.heartRateBpm > heartRate.max) {
        stats.maxHrEvent = toPeakEvent(sample, sample.heartRateBpm);
      }
      heartRate.add(sample.heartRateBpm);
    }
    // The scalar is the last beat of the array, never an additional beat.
    if (sample.rrIntervalsMs?.length) {
      for (const ms of sample.rrIntervalsMs) if (isRrInterval(ms)) rr.add(ms);
    } else if (isRrInterval(sample.hrvRrMs)) {
      rr.add(sample.hrvRrMs);
    }
    if (sample.isHighlight === true) highlights++;
    rpm.add(sample.rpm);
    throttle.add(sample.throttlePct);
    load.add(sample.engineLoadPct);
    coolant.add(sample.coolantTempC);
    oil.add(sample.oilTempC);
    battery.add(sample.batteryVoltage);
    altitude.add(sample.altitudeM);

    for (const field of OBD_FIELDS) {
      if (sample[field] !== null) seenParameters.add(field);
    }
    if (sample.extraPids) {
      for (const key of Object.keys(sample.extraPids)) {
        if (!key.startsWith('raw.') && !key.startsWith('offset.')) seenParameters.add(`extra:${key}`);
      }
    }
  }

  stats.hasObdData = seenParameters.size > 0;
  stats.hasObdSpeed = seenParameters.has('obdSpeedKmh');
  stats.distanceKm = samples[samples.length - 1].distanceKm;
  stats.durationMs = Math.max(activeDurationMs, elapsed);
  if (wasMoving) {
    stats.movingTimeMs += Math.max(0, (pauseEvents[segment]?.elapsedMs ?? stats.durationMs) - elapsed);
  }
  stats.avgSpeedKmh =
    seenParameters.has('obdSpeedKmh') && stats.durationMs > 0 ? stats.distanceKm / (stats.durationMs / 3_600_000) : 0;
  stats.movingAvgSpeedKmh =
    stats.movingTimeMs > 0 ? stats.distanceKm / (stats.movingTimeMs / 3_600_000) : 0;
  stats.maxAccelG = stats.maxAccelMs2 / GRAVITY_MS2;
  stats.maxDecelG = stats.maxDecelMs2 / GRAVITY_MS2;
  stats.highlightCount = highlights;
  stats.avgHeartRateBpm = heartRate.mean;
  stats.maxHeartRateBpm = heartRate.max;
  stats.avgRrMs = rr.mean;
  stats.minRrMs = rr.min;
  stats.maxRrMs = rr.max;
  stats.hasRrData = rr.min !== null;
  stats.maxRpm = rpm.max;
  stats.avgRpm = rpm.mean;
  stats.maxThrottlePct = throttle.max;
  stats.avgEngineLoadPct = load.mean;
  stats.maxCoolantTempC = coolant.max;
  stats.maxOilTempC = oil.max;
  stats.minBatteryVoltage = battery.min;
  stats.maxBatteryVoltage = battery.max;
  stats.minAltitudeM = altitude.min;
  stats.maxAltitudeM = altitude.max;
  stats.sampleCount = samples.length;
  stats.discoveredPidCount = seenParameters.size;

  return { ...stats, ...computeElevationGainLoss(samples), ...detectBestSprints(samples) };
}

/** Evenly decimated `[lat, lng]` polyline that always keeps the first and last valid fix. */
export function buildRoutePreview(
  samples: TelemetrySample[],
  maxPoints: number = 120
): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  for (const sample of samples) {
    if (!hasValidPosition(sample)) continue;
    const last = points[points.length - 1];
    if (last && last[0] === sample.latitude && last[1] === sample.longitude) continue;
    points.push([sample.latitude, sample.longitude]);
  }

  const limit = Math.max(0, Math.floor(maxPoints));
  if (points.length <= limit) return points;
  if (limit === 0) return [];
  if (limit === 1) return [points[0]];

  const step = (points.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, i) => points[Math.round(i * step)]);
}
