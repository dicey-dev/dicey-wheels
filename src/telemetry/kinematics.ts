import type { TelemetrySample } from '@/types';
import { GRAVITY_MS2 } from '@/config/bikeProfile';

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

/** Longitudinal acceleration beyond this is physically implausible for a motorcycle. */
export const MAX_PLAUSIBLE_ACCEL_MS2 = 15;
export const MAX_LEAN_DEG = 55;
export const ELEVATION_DEADBAND_M = 2.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function emaAlpha(dtMs: number, tauMs: number): number {
  return tauMs <= 0 ? 1 : 1 - Math.exp(-dtMs / tauMs);
}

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

/** Shortest signed rotation between two headings, -180..180 (positive = clockwise / right). */
export function headingDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

export interface AccelReading {
  accelMs2: number;
  accelG: number;
}

export interface AccelEstimatorOptions {
  /** Span of speed history used for the least-squares slope. */
  windowMs?: number;
  /** EMA time constant applied to the slope. */
  smoothingTauMs?: number;
  /** A longer gap between speeds restarts the estimate instead of averaging across it. */
  maxGapMs?: number;
  /** Weight of the bias-corrected IMU reading, 0..1. */
  imuWeight?: number;
}

/** Smoothed longitudinal acceleration from a stream of speed readings, optionally IMU-assisted. */
export class AccelEstimator {
  private readonly windowMs: number;
  private readonly smoothingTauMs: number;
  private readonly maxGapMs: number;
  private readonly imuWeight: number;

  private window: Array<{ t: number; v: number }> = [];
  private smoothed = 0;
  private consecutiveSpikes = 0;
  private imuBias: number | null = null;

  constructor(options: AccelEstimatorOptions = {}) {
    this.windowMs = options.windowMs ?? 1500;
    this.smoothingTauMs = options.smoothingTauMs ?? 300;
    this.maxGapMs = options.maxGapMs ?? 3500;
    this.imuWeight = clamp(options.imuWeight ?? 0.25, 0, 1);
  }

  /**
   * @param timestampMs time the speed was *measured*, so repeated polls of one reading are ignored
   * @param imuLongitudinalMs2 forward-axis acceleration. Mounting tilt leaks gravity into this
   *   axis, so a slowly-varying offset against the speed-derived value is learned and removed.
   */
  update(
    speedKmh: number,
    timestampMs: number,
    imuLongitudinalMs2: number | null = null
  ): AccelReading {
    if (!Number.isFinite(speedKmh) || !Number.isFinite(timestampMs)) return this.getReading();

    const v = speedKmh / 3.6;
    const last = this.window[this.window.length - 1];
    if (!last) {
      this.window.push({ t: timestampMs, v });
      return this.getReading();
    }

    const dtMs = timestampMs - last.t;
    if (dtMs === 0) return this.getReading();
    if (dtMs < 0 || dtMs > this.maxGapMs) {
      this.restartAt(timestampMs, v);
      return this.getReading();
    }

    const instant = (v - last.v) / (dtMs / 1000);
    if (Math.abs(instant) > MAX_PLAUSIBLE_ACCEL_MS2) {
      // One wild reading is noise. Several in a row mean the baseline itself was wrong.
      this.consecutiveSpikes += 1;
      if (this.consecutiveSpikes >= 3) this.restartAt(timestampMs, v);
      return this.getReading();
    }
    this.consecutiveSpikes = 0;

    this.window.push({ t: timestampMs, v });
    // Always retain two points so slow (~2 s) updates still produce a slope.
    while (this.window.length > 2 && timestampMs - this.window[0].t > this.windowMs) {
      this.window.shift();
    }

    const slope = this.windowSlope();
    const fused = this.fuseImu(slope, imuLongitudinalMs2, dtMs);
    this.smoothed += (fused - this.smoothed) * emaAlpha(dtMs, this.smoothingTauMs);
    this.smoothed = clamp(this.smoothed, -MAX_PLAUSIBLE_ACCEL_MS2, MAX_PLAUSIBLE_ACCEL_MS2);
    return this.getReading();
  }

  getReading(): AccelReading {
    return { accelMs2: this.smoothed, accelG: this.smoothed / GRAVITY_MS2 };
  }

  reset(): void {
    this.window = [];
    this.smoothed = 0;
    this.consecutiveSpikes = 0;
    this.imuBias = null;
  }

  private restartAt(t: number, v: number): void {
    this.window = [{ t, v }];
    this.smoothed = 0;
    this.consecutiveSpikes = 0;
  }

  private windowSlope(): number {
    const n = this.window.length;
    const t0 = this.window[0].t;
    let sumT = 0;
    let sumV = 0;
    for (const p of this.window) {
      sumT += (p.t - t0) / 1000;
      sumV += p.v;
    }
    const meanT = sumT / n;
    const meanV = sumV / n;
    let num = 0;
    let den = 0;
    for (const p of this.window) {
      const dt = (p.t - t0) / 1000 - meanT;
      num += dt * (p.v - meanV);
      den += dt * dt;
    }
    return den > 0 ? num / den : 0;
  }

  private fuseImu(speedAccel: number, imu: number | null, dtMs: number): number {
    if (imu === null || !Number.isFinite(imu)) return speedAccel;
    const offset = imu - speedAccel;
    if (this.imuBias === null) {
      this.imuBias = offset;
      return speedAccel;
    }
    const corrected = imu - this.imuBias;
    this.imuBias += (offset - this.imuBias) * emaAlpha(dtMs, 20_000);
    // Potholes and engine vibration must not masquerade as acceleration.
    if (Math.abs(corrected - speedAccel) > 4) return speedAccel;
    return speedAccel * (1 - this.imuWeight) + corrected * this.imuWeight;
  }
}

export interface LeanInput {
  speedKmh: number;
  timestampMs: number;
  headingDeg?: number | null;
  /** Time the heading was measured; defaults to `timestampMs`. */
  headingTimestampMs?: number;
  /** Rotation about the phone's up-pointing axis in rad/s (counter-clockwise positive). */
  gyroZ?: number | null;
}

export interface LeanAngleEstimatorOptions {
  smoothingTauMs?: number;
  /** Below this speed GPS heading is noise and a bike is effectively upright. */
  minSpeedKmh?: number;
  maxGapMs?: number;
}

/**
 * Lean angle for a coordinated turn, `atan(v * omega / g)`; negative = left, positive = right.
 * Heading change is preferred because it is independent of how the phone is mounted; the gyro is
 * used only while no heading rate is available.
 */
export class LeanAngleEstimator {
  private readonly smoothingTauMs: number;
  private readonly minSpeedKmh: number;
  private readonly maxGapMs: number;

  private smoothed = 0;
  private lastUpdateMs: number | null = null;
  private lastHeading: { deg: number; t: number } | null = null;
  private headingRate: { radPerSec: number; t: number } | null = null;

  constructor(options: LeanAngleEstimatorOptions = {}) {
    this.smoothingTauMs = options.smoothingTauMs ?? 400;
    this.minSpeedKmh = options.minSpeedKmh ?? 8;
    this.maxGapMs = options.maxGapMs ?? 3500;
  }

  update(input: LeanInput): number {
    const { speedKmh, timestampMs } = input;
    if (this.lastUpdateMs !== null) {
      const gap = timestampMs - this.lastUpdateMs;
      if (gap < 0 || gap > this.maxGapMs) this.reset();
    }
    const dtMs = this.lastUpdateMs === null ? null : timestampMs - this.lastUpdateMs;
    this.lastUpdateMs = timestampMs;

    if (!Number.isFinite(speedKmh) || speedKmh < this.minSpeedKmh) {
      this.lastHeading = null;
      this.headingRate = null;
      this.smoothTowards(0, dtMs);
      return this.smoothed;
    }

    const omega = this.yawRate(input);
    const raw = Math.atan(((speedKmh / 3.6) * omega) / GRAVITY_MS2) / DEG_TO_RAD;
    this.smoothTowards(clamp(raw, -MAX_LEAN_DEG, MAX_LEAN_DEG), dtMs);
    return this.smoothed;
  }

  getLeanDeg(): number {
    return this.smoothed;
  }

  reset(): void {
    this.smoothed = 0;
    this.lastUpdateMs = null;
    this.lastHeading = null;
    this.headingRate = null;
  }

  private smoothTowards(target: number, dtMs: number | null): void {
    this.smoothed =
      dtMs === null
        ? target
        : this.smoothed + (target - this.smoothed) * emaAlpha(dtMs, this.smoothingTauMs);
  }

  /** Yaw rate in rad/s, positive clockwise (right). */
  private yawRate(input: LeanInput): number {
    const { headingDeg, gyroZ, timestampMs } = input;
    if (headingDeg !== null && headingDeg !== undefined && Number.isFinite(headingDeg)) {
      const t = input.headingTimestampMs ?? timestampMs;
      const previous = this.lastHeading;
      if (!previous) {
        this.lastHeading = { deg: headingDeg, t };
      } else if (t !== previous.t) {
        const dt = (t - previous.t) / 1000;
        this.headingRate =
          dt > 0 && dt * 1000 <= this.maxGapMs
            ? { radPerSec: (headingDeltaDeg(previous.deg, headingDeg) * DEG_TO_RAD) / dt, t }
            : null;
        this.lastHeading = { deg: headingDeg, t };
      }
    }

    if (this.headingRate && timestampMs - this.headingRate.t <= this.maxGapMs) {
      return this.headingRate.radPerSec;
    }
    return gyroZ !== null && gyroZ !== undefined && Number.isFinite(gyroZ) ? -gyroZ : 0;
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
  samples: ReadonlyArray<Pick<TelemetrySample, 'altitudeM'>>,
  deadbandM: number = ELEVATION_DEADBAND_M
): ElevationChange {
  let gain = 0;
  let loss = 0;
  let direction: 'up' | 'down' | null = null;
  let low = Infinity;
  let high = -Infinity;

  for (const { altitudeM } of samples) {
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
  samples: ReadonlyArray<Pick<TelemetrySample, 'speedKmh' | 'timestamp'>>
): SprintResults {
  let best60: number | null = null;
  let best100: number | null = null;
  let startMs: number | null = null;
  let peakKmh = 0;
  let previous: { speedKmh: number; timestamp: number } | null = null;

  for (const { speedKmh, timestamp } of samples) {
    if (!Number.isFinite(speedKmh)) continue;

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
