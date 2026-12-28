import type { TelemetrySample } from '@/types';
import { GRAVITY_MS2 } from '@/config/bikeProfile';

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

/** Longitudinal acceleration beyond this is physically implausible for a motorcycle. */
export const MAX_PLAUSIBLE_ACCEL_MS2 = 15;
export const ELEVATION_DEADBAND_M = 2.5;

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial great-circle bearing in degrees, 0..360 clockwise from true north. */
export function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
  return (Math.atan2(y, x) / DEG_TO_RAD + 360) % 360;
}

/** Successive, distinct 010D measurements on the ECU poll clock. */
export class AccelEstimator {
  private previous: { speedKmh: number; timestamp: number } | null = null;

  reset(): void {
    this.previous = null;
  }

  update(speedKmh: number, timestamp: number) {
    const previous = this.previous;
    const dt = previous ? timestamp - previous.timestamp : 0;
    if (!previous || dt > 0) this.previous = { speedKmh, timestamp };
    const accelMs2 = previous && dt > 0 && dt <= 3000
      ? (speedKmh - previous.speedKmh) / 3.6 / (dt / 1000)
      : 0;
    return { accelMs2, accelG: accelMs2 / GRAVITY_MS2 };
  }
}

export interface ElevationChange {
  elevationGainM: number;
  elevationLossM: number;
}

/**
 * Accumulated climb and descent. A change of direction only counts once altitude has moved
 * `deadbandM` away from the last extreme, so GPS noise inside the band adds nothing.
 */
export function computeElevationGainLoss(
  samples: ReadonlyArray<Pick<TelemetrySample, 'altitudeM' | 'segmentIndex'>>,
  deadbandM: number = ELEVATION_DEADBAND_M
): ElevationChange {
  let gain = 0;
  let loss = 0;
  let direction: 'up' | 'down' | null = null;
  let low = Infinity;
  let high = -Infinity;

  let segment = 0;
  for (const { altitudeM, segmentIndex = 0 } of samples) {
    if (segment !== segmentIndex) {
      segment = segmentIndex;
      direction = null;
      low = Infinity;
      high = -Infinity;
    }
    if (altitudeM === null || !Number.isFinite(altitudeM)) continue;

    if (direction === null) {
      low = Math.min(low, altitudeM);
      high = Math.max(high, altitudeM);
      if (altitudeM - low >= deadbandM) {
        direction = 'up';
        gain += altitudeM - low;
        high = altitudeM;
      } else if (high - altitudeM >= deadbandM) {
        direction = 'down';
        loss += high - altitudeM;
        low = altitudeM;
      }
    } else if (direction === 'up') {
      if (altitudeM > high) {
        gain += altitudeM - high;
        high = altitudeM;
      } else if (high - altitudeM >= deadbandM) {
        direction = 'down';
        loss += high - altitudeM;
        low = altitudeM;
      }
    } else if (altitudeM < low) {
      loss += low - altitudeM;
      low = altitudeM;
    } else if (altitudeM - low >= deadbandM) {
      direction = 'up';
      gain += altitudeM - low;
      high = altitudeM;
    }
  }
  return { elevationGainM: gain, elevationLossM: loss };
}

export interface SprintResults {
  bestZeroToSixtySec: number | null;
  bestZeroToHundredSec: number | null;
}

const SPRINT_START_KMH = 3;
/** A gear change costs a little speed; anything beyond this means the rider backed off. */
const SPRINT_MAX_SPEED_LOSS_KMH = 8;
const SPRINT_MAX_GAP_MS = 5000;
const SPRINT_LIMIT_60_SEC = 30;
const SPRINT_LIMIT_100_SEC = 60;

/**
 * Fastest standing-start 0-60 and 0-100 km/h. Timing starts at the last reading at or below
 * 3 km/h and the finish is interpolated between readings. Runs interrupted by a data gap,
 * a lift-off, or a GPS jump are discarded.
 */
export function detectBestSprints(
  samples: ReadonlyArray<Pick<TelemetrySample, 'speedKmh' | 'timestamp' | 'segmentIndex'> & { obdSpeedKmh?: number | null }>
): SprintResults {
  let best60: number | null = null;
  let best100: number | null = null;
  let startMs: number | null = null;
  let peakKmh = 0;
  let previous: { speedKmh: number; timestamp: number } | null = null;

  let segment = 0;
  for (const { speedKmh, timestamp, segmentIndex = 0, obdSpeedKmh } of samples) {
    if (segment !== segmentIndex || obdSpeedKmh === null || !Number.isFinite(speedKmh)) {
      segment = segmentIndex;
      startMs = null;
      previous = null;
      if (obdSpeedKmh === null || !Number.isFinite(speedKmh)) continue;
    }

    if (speedKmh <= SPRINT_START_KMH) {
      startMs = timestamp;
      peakKmh = speedKmh;
    } else if (startMs !== null && previous) {
      const dtMs = timestamp - previous.timestamp;
      const accel = (speedKmh - previous.speedKmh) / 3.6 / (dtMs / 1000);
      const broken =
        dtMs <= 0 ||
        dtMs > SPRINT_MAX_GAP_MS ||
        Math.abs(accel) > MAX_PLAUSIBLE_ACCEL_MS2 ||
        speedKmh < peakKmh - SPRINT_MAX_SPEED_LOSS_KMH;

      if (broken) {
        startMs = null;
      } else {
        const from = previous;
        const start = startMs;
        const crossingSec = (target: number): number | null => {
          if (peakKmh >= target || speedKmh < target) return null;
          const fraction = (target - from.speedKmh) / (speedKmh - from.speedKmh);
          return (from.timestamp + fraction * dtMs - start) / 1000;
        };
        const t60 = crossingSec(60);
        if (t60 !== null && t60 <= SPRINT_LIMIT_60_SEC && (best60 === null || t60 < best60)) {
          best60 = t60;
        }
        const t100 = crossingSec(100);
        if (t100 !== null) {
          if (t100 <= SPRINT_LIMIT_100_SEC && (best100 === null || t100 < best100)) best100 = t100;
          startMs = null;
        }
        peakKmh = Math.max(peakKmh, speedKmh);
      }
    }
    previous = { speedKmh, timestamp };
  }
  return { bestZeroToSixtySec: best60, bestZeroToHundredSec: best100 };
}
