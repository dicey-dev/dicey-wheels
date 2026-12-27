import type {
  BikeProfile,
  CalibrationOffsets,
  GpsSample,
  ImuSample,
  ObdSnapshot,
  PidReading,
  TelemetrySample,
} from '@/types';
import {
  applyCalibrationToSnapshot,
  applySpeedCalibration,
  DEFAULT_CALIBRATION_OFFSETS,
} from '@/config/bikeProfile';
import { GearEstimator } from './gearEstimator';
import { AccelEstimator, haversineDistanceKm, LeanAngleEstimator } from './kinematics';
import { HEART_RATE_FRESH_MS, isHeartRate } from './watchMetrics';
import { hasValidPosition } from './rideStats';

/** OBD data older than this is ignored and GPS takes over. */
export const OBD_FRESH_MS = 3000;
const GPS_SPEED_FRESH_MS = 5000;
const GPS_POSITION_FRESH_MS = 10_000;
const IMU_FRESH_MS = 1000;
const MAX_POSITION_ERROR_M = 100;
const MAX_GPS_SPEED_KMH = 220;
const MAX_SPEED_ERROR_M = 50;
const GPS_JUMP_KMH = 35;
/** Max plausible motorcycle acceleration on GPS (~7.8 m/s^2 = 28 km/h per second). */
const MAX_GPS_ACCEL_KMH_PER_S = 28;
const GPS_CONFIRM_WINDOW_MS = 4000;
const OBD_MEDIUM_FRESH_MS = 10_000;
const OBD_SLOW_FRESH_MS = 45_000;
/** Longest interval bridged by integrating speed; beyond it the straight-line GPS distance is used. */
const MAX_INTEGRATION_GAP_MS = 5000;

const SPEED_PID = '010D';

function isUsableGpsPosition(gps: GpsSample | null): gps is GpsSample {
  return (
    gps !== null &&
    hasValidPosition(gps) &&
    (gps.accuracyM === null || gps.accuracyM <= MAX_POSITION_ERROR_M)
  );
}

type SnapshotField = Exclude<
  keyof ObdSnapshot,
  'timestamp' | 'connected' | 'transport' | 'rawReadings'
>;

/** PIDs that have a dedicated TelemetrySample column, keyed by the snapshot field feeding it. */
const COLUMN_PIDS: Record<string, SnapshotField> = {
  '0104': 'engineLoadPct',
  '0105': 'coolantTempC',
  '010B': 'mapKpa',
  '010C': 'rpm',
  '010D': 'speedKmh',
  '010E': 'timingAdvanceDeg',
  '010F': 'intakeTempC',
  '0111': 'throttlePct',
  '012F': 'fuelLevelPct',
  '0142': 'batteryVoltage',
  '015C': 'oilTempC',
  '015E': 'fuelRateLph',
};

/**
 * Snapshot fields without a TelemetrySample column. Normally they also arrive through
 * `rawReadings`; when they do not, they are stored under these names.
 */
const EXTRA_FIELDS: ReadonlyArray<{ field: SnapshotField; pids: string[]; label: string }> = [
  { field: 'shortTermFuelTrimPct', pids: ['0106'], label: 'STFT' },
  { field: 'longTermFuelTrimPct', pids: ['0107'], label: 'LTFT' },
  { field: 'mafGs', pids: ['0110'], label: 'MAF' },
  { field: 'o2Voltage', pids: ['0114', '0115'], label: 'O2 Voltage' },
  { field: 'runTimeSec', pids: ['011F'], label: 'Run Time' },
  { field: 'barometricKpa', pids: ['0133'], label: 'Baro' },
  { field: 'catalystTempC', pids: ['013C'], label: 'Catalyst Temp' },
  { field: 'lambda', pids: ['0124', '0134', '0144'], label: 'Lambda' },
  { field: 'ambientTempC', pids: ['0146'], label: 'Ambient Temp' },
];

function normalizePid(pid: string): string {
  return pid.replace(/\s+/g, '').toUpperCase();
}

function finiteOrNull(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) ? value : null;
}

/** Platforms report "unavailable" speed and heading as negative numbers. */
function nonNegativeOrNull(value: number | null | undefined): number | null {
  const finite = finiteOrNull(value);
  return finite !== null && finite >= 0 ? finite : null;
}

function isStoredInColumn(pid: string, reading: PidReading, obd: ObdSnapshot): boolean {
  const field = COLUMN_PIDS[pid];
  if (!field) return false;
  const columnValue = finiteOrNull(obd[field]);
  if (columnValue === null) return false;
  // The voltage column may hold the adapter's own ATRV measurement instead of this PID.
  if (field === 'batteryVoltage' && reading.numericValue !== null) {
    return Math.abs(columnValue - reading.numericValue) < 0.05;
  }
  return true;
}

/**
 * Every decoded parameter that has no column of its own, keyed by its short name (or
 * `"name (PID)"` if two parameters share one). Returns undefined when there are none.
 */
export function collectExtraPids(obd: ObdSnapshot): Record<string, number | string> | undefined {
  const extras: Record<string, number | string> = {};
  const seenPids = new Set<string>();

  for (const [key, reading] of Object.entries(obd.rawReadings)) {
    const pid = normalizePid(reading.pid || key);
    seenPids.add(pid);
    if (isStoredInColumn(pid, reading, obd)) continue;
    const value = reading.numericValue ?? reading.value;
    if (typeof value === 'number' ? !Number.isFinite(value) : !value) continue;
    const name = reading.shortName || reading.name || pid;
    extras[name in extras ? `${name} (${pid})` : name] = value;
  }

  for (const { field, pids, label } of EXTRA_FIELDS) {
    const value = finiteOrNull(obd[field]);
    if (value === null || label in extras || pids.some((pid) => seenPids.has(pid))) continue;
    extras[label] = value;
  }
  return Object.keys(extras).length > 0 ? extras : undefined;
}

interface SpeedReading {
  source: 'obd' | 'gps';
  speedKmh: number;
  measuredAtMs: number;
}

/**
 * Merges the latest bike, GPS and IMU readings into one TelemetrySample per tick.
 *
 * Timestamps must share one clock (`Date.now()`). IMU axes follow the phone lying flat with its
 * top edge towards the front wheel: Y forward, Z up.
 */
export class SensorFusionEngine {
  private readonly gearEstimator: GearEstimator;
  private readonly accelEstimator = new AccelEstimator();
  private readonly leanEstimator = new LeanAngleEstimator();

  private rideId: string;
  private rawObd: ObdSnapshot | null = null;
  private windowPeakSpeedKmh: SpeedReading | null = null;
  private windowPeakRpm: { rpm: number; measuredAtMs: number } | null = null;
  private obd: ObdSnapshot | null = null;
  private gps: GpsSample | null = null;
  private lastValidGps: GpsSample | null = null;
  private heartRate: { bpm: number; timestamp: number } | null = null;
  private highlightPending = false;
  private imu: ImuSample | null = null;
  private acceptedGps: SpeedReading | null = null;
  private pendingGps: SpeedReading | null = null;
  private gpsSpeed: SpeedReading | null = null;

  private lastTickMs: number | null = null;
  private elapsedMs = 0;
  private distanceKm = 0;
  private lastSpeedKmh = 0;
  private lastSource: SpeedReading['source'] | null = null;
  private lastPosition: { latitude: number; longitude: number } | null = null;

  constructor(
    bikeProfile: BikeProfile,
    rideId: string = '',
    private calibration: CalibrationOffsets = DEFAULT_CALIBRATION_OFFSETS
  ) {
    this.gearEstimator = new GearEstimator(bikeProfile);
    this.rideId = rideId;
  }

  /** Clears all state and starts the elapsed clock at `startMs` (default: the first tick). */
  start(rideId: string, startMs: number | null = null): void {
    this.rideId = rideId;
    this.rawObd = this.obd = null;
    this.gps = null;
    this.lastValidGps = null;
    this.imu = null;
    this.heartRate = null;
    this.highlightPending = false;
    this.acceptedGps = this.pendingGps = this.gpsSpeed = null;
    this.elapsedMs = 0;
    this.distanceKm = 0;
    this.lastPosition = null;
    this.resetMotion();
    this.lastTickMs = startMs;
  }

  /** Adds the time since the last tick, then stops the clock until `resume`. */
  pause(nowMs: number): void {
    this.advanceClock(nowMs);
    this.lastPosition = null;
    this.resetMotion();
  }

  /** Restarts the clock; time and movement since `pause` are excluded from the ride. */
  resume(nowMs: number): void {
    this.clearPeaks();
    this.lastTickMs = nowMs;
  }

  setRideId(rideId: string): void {
    this.rideId = rideId;
  }

  setCalibration(calibration: CalibrationOffsets): void {
    this.calibration = calibration;
    this.clearPeaks();
    this.accelEstimator.reset();
    this.obd = this.rawObd && applyCalibrationToSnapshot(this.rawObd, calibration);
  }

  private clearPeaks(): void {
    this.windowPeakSpeedKmh = null;
    this.windowPeakRpm = null;
  }

  updateObd(raw: ObdSnapshot | null): void {
    const previous = this.rawObd;
    if (raw === previous) return;
    this.rawObd = raw;
    const obd = raw?.connected ? applyCalibrationToSnapshot(raw, this.calibration) : null;
    this.obd = obd;
    if (!obd) return;

    // Poll batches can straddle a tick. Compare PID timestamps to the last poll,
    // not the tick time, so a late batch still contributes its newly observed peak.
    const speed = this.readObdSpeed(obd, obd.timestamp);
    const previousSpeedAt = previous?.rawReadings[SPEED_PID]?.timestamp ?? previous?.timestamp;
    if (
      speed && (speed.measuredAtMs !== previousSpeedAt || raw?.speedKmh !== previous?.speedKmh) &&
      speed.speedKmh >= (this.windowPeakSpeedKmh?.speedKmh ?? 0)
    ) {
      this.windowPeakSpeedKmh = speed;
    }
    const rpm = nonNegativeOrNull(obd.rpm);
    const measuredAtMs = obd.rawReadings['010C']?.timestamp ?? obd.timestamp;
    const previousRpmAt = previous?.rawReadings['010C']?.timestamp ?? previous?.timestamp;
    if (
      rpm !== null && (measuredAtMs !== previousRpmAt || raw?.rpm !== previous?.rpm) &&
      obd.timestamp - measuredAtMs <= OBD_FRESH_MS && rpm >= (this.windowPeakRpm?.rpm ?? 0)
    ) {
      this.windowPeakRpm = { rpm, measuredAtMs };
    }
  }

  updateGps(gps: GpsSample | null): void {
    // The same fix may be supplied by the foreground watcher, service, and timer.
    if (gps && this.gps && gps.timestamp <= this.gps.timestamp) return;
    this.gps = gps;
    this.gpsSpeed = null;
    const pending = this.pendingGps;
    this.pendingGps = null;
    if (!gps || (gps.accuracyM !== null && gps.accuracyM > MAX_SPEED_ERROR_M)) return;

    let speedKmh = nonNegativeOrNull(gps.speedKmh);
    if (isUsableGpsPosition(gps)) {
      const previous = this.lastValidGps;
      this.lastValidGps = gps;
      if (speedKmh === null && previous) {
        const dt = gps.timestamp - previous.timestamp;
        if (dt > 0 && dt <= GPS_POSITION_FRESH_MS) {
          speedKmh = haversineDistanceKm(
            previous.latitude, previous.longitude, gps.latitude, gps.longitude
          ) * 3_600_000 / dt;
        }
      }
    }
    if (speedKmh === null || !Number.isFinite(speedKmh) || speedKmh > MAX_GPS_SPEED_KMH) return;

    const reading: SpeedReading = { source: 'gps', speedKmh, measuredAtMs: gps.timestamp };
    const previous = this.acceptedGps;
    const recentPending = pending && gps.timestamp - pending.measuredAtMs <= GPS_CONFIRM_WINDOW_MS;
    const confirmed = recentPending && Math.abs(speedKmh - pending.speedKmh) <= GPS_JUMP_KMH;
    const dtMs = previous ? gps.timestamp - previous.measuredAtMs : 0;
    const withinFreshInterval = dtMs > 0 && dtMs <= GPS_POSITION_FRESH_MS;
    const maxPlausibleDelta = Math.max(GPS_JUMP_KMH, MAX_GPS_ACCEL_KMH_PER_S * (dtMs / 1000));
    if (
      previous &&
      !confirmed &&
      speedKmh - previous.speedKmh > maxPlausibleDelta &&
      (withinFreshInterval || recentPending)
    ) {
      this.pendingGps = reading;
      // Hold the last good fix (including its timestamp) until another fix confirms the jump.
      this.gpsSpeed = previous;
      return;
    }
    this.gpsSpeed = this.acceptedGps = reading;
  }

  private speeds(nowMs: number) {
    const obd = this.obd?.connected && nowMs - this.obd.timestamp <= OBD_FRESH_MS ? this.obd : null;
    const obdSpeed = this.readObdSpeed(obd, nowMs);
    const gps = this.gpsSpeed;
    // Calibration offsets correct OBD wheel-speed bias; GPS stays the uncalibrated reference.
    const gpsSpeed = gps && nowMs - gps.measuredAtMs <= GPS_SPEED_FRESH_MS ? gps : null;
    const source = this.calibration.speedSource;
    const speed = source === 'gps' ? gpsSpeed : source === 'obd' ? obdSpeed : obdSpeed ?? gpsSpeed;
    return { obd, obdSpeed, gpsSpeed, speed };
  }

  /** Inspect current motion without advancing time, distance, or consuming inter-tick peaks. */
  currentSpeedKmh(nowMs: number): number {
    return this.speeds(nowMs).speed?.speedKmh ?? 0;
  }

  /** Returns measured speed when a fresh source is available, or null when motion is unknown. */
  currentMeasuredSpeedKmh(nowMs: number): number | null {
    return this.speeds(nowMs).speed?.speedKmh ?? null;
  }

  updateHeartRate(bpm: number | null, timestampMs = Date.now()): void {
    this.heartRate = isHeartRate(bpm) ? { bpm, timestamp: timestampMs } : null;
  }

  markNextSampleHighlight(): void {
    this.highlightPending = true;
  }

  updateImu(imu: ImuSample | null): void {
    this.imu = imu;
  }

  tick(nowMs: number): TelemetrySample {
    const { obd, obdSpeed, gpsSpeed, speed } = this.speeds(nowMs);
    const gps = this.gps;
    const gpsAgeMs = gps ? nowMs - gps.timestamp : Infinity;
    const imu = this.imu && nowMs - this.imu.timestamp <= IMU_FRESH_MS ? this.imu : null;

    const speedKmh = speed?.speedKmh ?? 0;
    const peak = this.windowPeakSpeedKmh;
    const peakRpm = this.windowPeakRpm;
    this.clearPeaks();
    // Keep distance, acceleration and gear based on the simultaneous live readings.
    const recordedSpeed = peak && this.calibration.speedSource !== 'gps' &&
      nowMs - peak.measuredAtMs <= OBD_FRESH_MS
      ? Math.max(peak.speedKmh, speedKmh)
      : speedKmh;

    const position =
      gps &&
      gpsAgeMs <= GPS_POSITION_FRESH_MS &&
      (gps.accuracyM === null || gps.accuracyM <= MAX_POSITION_ERROR_M) &&
      hasValidPosition(gps)
        ? gps
        : null;
    const headingDeg = position ? nonNegativeOrNull(position.headingDeg) : null;

    // The two sources disagree by a few km/h; switching between them is not acceleration.
    if ((speed?.source ?? null) !== this.lastSource) this.accelEstimator.reset();
    this.lastSource = speed?.source ?? null;
    const { accelMs2, accelG } = speed
      ? this.accelEstimator.update(speed.speedKmh, speed.measuredAtMs, imu ? imu.accelY : null)
      : { accelMs2: 0, accelG: 0 };

    const leanAngleDeg = this.leanEstimator.update({
      speedKmh,
      timestampMs: nowMs,
      headingDeg,
      headingTimestampMs: gps?.timestamp,
      gyroZ: imu ? imu.gyroZ : null,
    });

    this.accumulateDistance(speedKmh, position, nowMs);
    this.advanceClock(nowMs);

    const rpm = this.readFreshObdNumber(obd, 'rpm', [{ pid: '010C', maxAgeMs: OBD_FRESH_MS }], nowMs);
    const age = this.heartRate ? nowMs - this.heartRate.timestamp : Infinity;
    const highlight = this.highlightPending;
    this.highlightPending = false;
    const extraPids = obd && this.rawObd ? collectExtraPids(this.rawObd) : undefined;
    return {
      rideId: this.rideId,
      timestamp: nowMs,
      elapsedMs: this.elapsedMs,
      latitude: position ? position.latitude : null,
      longitude: position ? position.longitude : null,
      altitudeM: position ? finiteOrNull(position.altitudeM) : null,
      gpsAccuracyM: gps && gpsAgeMs <= GPS_POSITION_FRESH_MS ? finiteOrNull(gps.accuracyM) : null,
      headingDeg,
      speedKmh: recordedSpeed,
      obdSpeedKmh: obdSpeed?.speedKmh ?? null,
      gpsSpeedKmh: gpsSpeed?.speedKmh ?? null,
      rpm: peakRpm && nowMs - peakRpm.measuredAtMs <= OBD_FRESH_MS
        ? Math.max(peakRpm.rpm, rpm ?? 0)
        : rpm,
      gear: this.gearEstimator.update(rpm, speed ? speedKmh : null, nowMs),
      throttlePct: this.readFreshObdNumber(
        obd,
        'throttlePct',
        [
          { pid: '0111', maxAgeMs: OBD_FRESH_MS },
          { pid: '0145', maxAgeMs: OBD_MEDIUM_FRESH_MS },
        ],
        nowMs
      ),
      engineLoadPct: this.readFreshObdNumber(
        obd,
        'engineLoadPct',
        [
          { pid: '0104', maxAgeMs: OBD_FRESH_MS },
          { pid: '0143', maxAgeMs: OBD_SLOW_FRESH_MS },
        ],
        nowMs
      ),
      coolantTempC: this.readFreshObdNumber(obd, 'coolantTempC', [{ pid: '0105', maxAgeMs: OBD_SLOW_FRESH_MS }], nowMs),
      intakeTempC: this.readFreshObdNumber(obd, 'intakeTempC', [{ pid: '010F', maxAgeMs: OBD_SLOW_FRESH_MS }], nowMs),
      oilTempC: this.readFreshObdNumber(obd, 'oilTempC', [{ pid: '015C', maxAgeMs: OBD_SLOW_FRESH_MS }], nowMs),
      batteryVoltage: this.readFreshObdNumber(obd, 'batteryVoltage', [{ pid: '0142', maxAgeMs: OBD_SLOW_FRESH_MS }], nowMs),
      mapKpa: this.readFreshObdNumber(obd, 'mapKpa', [{ pid: '010B', maxAgeMs: OBD_MEDIUM_FRESH_MS }], nowMs),
      timingAdvanceDeg: this.readFreshObdNumber(obd, 'timingAdvanceDeg', [{ pid: '010E', maxAgeMs: OBD_MEDIUM_FRESH_MS }], nowMs),
      fuelLevelPct: this.readFreshObdNumber(obd, 'fuelLevelPct', [{ pid: '012F', maxAgeMs: OBD_SLOW_FRESH_MS }], nowMs),
      fuelRateLph: this.readFreshObdNumber(obd, 'fuelRateLph', [{ pid: '015E', maxAgeMs: OBD_MEDIUM_FRESH_MS }], nowMs),
      accelMs2,
      accelG,
      lateralG: Math.tan((leanAngleDeg * Math.PI) / 180),
      leanAngleDeg,
      distanceKm: this.distanceKm,
      heartRateBpm: this.heartRate && age >= 0 && age <= HEART_RATE_FRESH_MS ? this.heartRate.bpm : null,
      ...(highlight ? { isHighlight: true } : {}),
      ...(extraPids ? { extraPids } : {}),
    };
  }

  private readFreshObdNumber(
    obd: ObdSnapshot | null,
    field: SnapshotField,
    candidates: ReadonlyArray<{ pid: string; maxAgeMs: number }>,
    nowMs: number
  ): number | null {
    const value = finiteOrNull(obd?.[field]);
    if (!obd || value === null) return null;
    for (const { pid, maxAgeMs } of candidates) {
      const reading = obd.rawReadings[pid];
      if (reading) {
        return nowMs - reading.timestamp <= maxAgeMs ? value : null;
      }
    }
    return value;
  }

  private readObdSpeed(obd: ObdSnapshot | null, nowMs: number): SpeedReading | null {
    const speedKmh = nonNegativeOrNull(obd?.speedKmh);
    if (!obd || speedKmh === null) return null;
    // The snapshot stays fresh while any PID answers, so check the speed reading itself.
    const measuredAtMs = obd.rawReadings[SPEED_PID]?.timestamp ?? obd.timestamp;
    if (nowMs - measuredAtMs > OBD_FRESH_MS) return null;
    return { source: 'obd', speedKmh, measuredAtMs };
  }

  private accumulateDistance(
    speedKmh: number,
    position: { latitude: number; longitude: number } | null,
    nowMs: number
  ): void {
    const dtMs = this.lastTickMs === null ? 0 : nowMs - this.lastTickMs;
    if (dtMs > 0 && dtMs <= MAX_INTEGRATION_GAP_MS) {
      this.distanceKm += (((speedKmh + this.lastSpeedKmh) / 2) * dtMs) / 3_600_000;
    } else if (dtMs > MAX_INTEGRATION_GAP_MS && position && this.lastPosition) {
      this.distanceKm += haversineDistanceKm(
        this.lastPosition.latitude,
        this.lastPosition.longitude,
        position.latitude,
        position.longitude
      );
    }
    this.lastSpeedKmh = speedKmh;
    if (position) {
      this.lastPosition = { latitude: position.latitude, longitude: position.longitude };
    }
  }

  /** Elapsed time never decreases, even if the wall clock is corrected backwards mid-ride. */
  private advanceClock(nowMs: number): void {
    if (this.lastTickMs !== null) this.elapsedMs += Math.max(0, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;
  }

  private resetMotion(): void {
    this.clearPeaks();
    this.gearEstimator.reset();
    this.accelEstimator.reset();
    this.leanEstimator.reset();
    this.lastSpeedKmh = 0;
    this.lastSource = null;
  }
}
