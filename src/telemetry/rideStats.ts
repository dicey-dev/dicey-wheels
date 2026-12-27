import type { PeakEvent, RideStats, TelemetrySample } from '@/types';
import { GRAVITY_MS2 } from '@/config/bikeProfile';
import { computeElevationGainLoss, detectBestSprints, haversineDistanceKm } from './kinematics';
import { estimateRideCalories, isHeartRate } from './watchMetrics';

export const MOVING_SPEED_KMH = 2.5;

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

export function createEmptyRideStats(): RideStats {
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
    gear: sample.gear,
  };
}

/**
 * Prefers the cumulative distance recorded live. Data without it (e.g. imported tracks) falls
 * back to the GPS path, then to integrating speed.
 */
function computeDistanceKm(samples: TelemetrySample[]): number {
  const recorded = samples[samples.length - 1].distanceKm - samples[0].distanceKm;
  if (recorded > 0) return recorded;

  let gpsKm = 0;
  let speedKm = 0;
  let lastFix: { latitude: number; longitude: number } | null = null;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (hasValidPosition(sample)) {
      if (lastFix && sample.speedKmh >= MOVING_SPEED_KMH) {
        gpsKm += haversineDistanceKm(
          lastFix.latitude,
          lastFix.longitude,
          sample.latitude,
          sample.longitude
        );
      }
      lastFix = { latitude: sample.latitude, longitude: sample.longitude };
    }
    if (i > 0) {
      const hours = Math.max(0, sample.elapsedMs - samples[i - 1].elapsedMs) / 3_600_000;
      speedKm += ((sample.speedKmh + samples[i - 1].speedKmh) / 2) * hours;
    }
  }
  return gpsKm > 0 ? gpsKm : speedKm;
}

export function computeRideStats(samples: TelemetrySample[], riderWeightKg = 75): RideStats {
  const stats = createEmptyRideStats();
  if (samples.length === 0) return stats;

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

  let previous: TelemetrySample | null = null;
  for (const sample of samples) {
    if (previous) {
      const dtMs = Math.max(0, sample.elapsedMs - previous.elapsedMs);
      if ((sample.speedKmh + previous.speedKmh) / 2 >= MOVING_SPEED_KMH) {
        stats.movingTimeMs += dtMs;
      }
    }
    previous = sample;

    if (sample.speedKmh > stats.topSpeedKmh) {
      stats.topSpeedKmh = sample.speedKmh;
      stats.topSpeedEvent = toPeakEvent(sample, sample.speedKmh);
    }
    if (sample.accelMs2 > stats.maxAccelMs2) {
      stats.maxAccelMs2 = sample.accelMs2;
      stats.maxAccelEvent = toPeakEvent(sample, sample.accelMs2);
    }
    if (-sample.accelMs2 > stats.maxDecelMs2) {
      stats.maxDecelMs2 = -sample.accelMs2;
      stats.maxDecelEvent = toPeakEvent(sample, -sample.accelMs2);
    }
    stats.maxLeanLeftDeg = Math.max(stats.maxLeanLeftDeg, -sample.leanAngleDeg);
    stats.maxLeanRightDeg = Math.max(stats.maxLeanRightDeg, sample.leanAngleDeg);

    if (isHeartRate(sample.heartRateBpm)) heartRate.add(sample.heartRateBpm);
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
      for (const key of Object.keys(sample.extraPids)) seenParameters.add(`extra:${key}`);
    }
  }

  stats.distanceKm = computeDistanceKm(samples);
  stats.durationMs = Math.max(0, samples[samples.length - 1].elapsedMs - samples[0].elapsedMs);
  stats.avgSpeedKmh =
    stats.durationMs > 0 ? stats.distanceKm / (stats.durationMs / 3_600_000) : 0;
  stats.movingAvgSpeedKmh =
    stats.movingTimeMs > 0 ? stats.distanceKm / (stats.movingTimeMs / 3_600_000) : 0;
  stats.maxAccelG = stats.maxAccelMs2 / GRAVITY_MS2;
  stats.maxDecelG = stats.maxDecelMs2 / GRAVITY_MS2;
  stats.highlightCount = highlights;
  stats.avgHeartRateBpm = heartRate.mean;
  stats.maxHeartRateBpm = heartRate.max;
  if (stats.avgHeartRateBpm !== null) {
    stats.caloriesKcal = estimateRideCalories(stats.avgHeartRateBpm, stats.durationMs, riderWeightKg);
  }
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
  stats.hasObdData = seenParameters.size > 0;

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
