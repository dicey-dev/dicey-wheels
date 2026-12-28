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
  DEFAULT_CALIBRATION_OFFSETS,
} from '@/config/bikeProfile';
import { AccelEstimator, haversineDistanceKm } from './kinematics';
import { isHeartRate, WatchWindow, type WatchBatch } from './watchMetrics';
import { hasValidPosition } from './rideStats';

/** OBD data older than this is unavailable. */
export const OBD_FRESH_MS = 3000;
const GPS_SPEED_FRESH_MS = 5000;
const GPS_POSITION_FRESH_MS = 10_000;
const MAX_POSITION_ERROR_M = 100;
const MAX_GPS_SPEED_KMH = 220;
const MAX_SPEED_ERROR_M = 50;
const OBD_MEDIUM_FRESH_MS = 10_000;
const OBD_SLOW_FRESH_MS = 45_000;
const MAX_INTEGRATION_GAP_MS = 5000;

const SPEED_PID = '010D';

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
  speedKmh: number;
  measuredAtMs: number;
}

/** One bike/route/watch sample per heartbeat. Phone orientation is irrelevant. */
export class SensorFusionEngine {
  private readonly accelEstimator = new AccelEstimator();
  private segmentIndex = 0;
  private watch = new WatchWindow();
  private rideId: string;
  private rawObd: ObdSnapshot | null = null;
  private windowPeakSpeedKmh: SpeedReading | null = null;
  private windowPeakRpm: { rpm: number; measuredAtMs: number } | null = null;
  private obd: ObdSnapshot | null = null;
  private gps: GpsSample | null = null;
  private highlightPending = false;
  private lastTickMs: number | null = null;
  private elapsedMs = 0;
  private distanceKm = 0;
  private lastSpeedKmh: number | null = null;
  private lastPosition: GpsSample | null = null;

  constructor(
    _bikeProfile: BikeProfile,
    rideId: string = '',
    private calibration: CalibrationOffsets = DEFAULT_CALIBRATION_OFFSETS
  ) {
    this.rideId = rideId;
  }

  /** Clears all state and starts the elapsed clock at `startMs` (default: the first tick). */
  start(rideId: string, startMs: number | null = null): void {
    this.rideId = rideId;
    this.rawObd = this.obd = null;
    this.gps = null;
    this.segmentIndex = 0;
    this.elapsedMs = 0;
    this.distanceKm = 0;
    this.resetMotion();
    this.lastTickMs = startMs;
  }

  /** Adds the time since the last tick, then stops the clock until `resume`. */
  pause(nowMs: number): void {
    this.advanceClock(nowMs);
    this.resetMotion();
  }

  /** Restarts the clock; time and movement since `pause` are excluded from the ride. */
  resume(nowMs: number): void {
    this.resetMotion();
    this.segmentIndex++;
    this.lastTickMs = nowMs;
  }

  get activeDurationMs(): number {
    return this.elapsedMs;
  }

  setCalibration(calibration: CalibrationOffsets): void {
    this.calibration = calibration;
    this.clearPeaks();
    this.accelEstimator.reset();
    this.lastSpeedKmh = null;
    this.obd = this.rawObd?.connected ? applyCalibrationToSnapshot(this.rawObd, calibration) : null;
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
    if (!obd) {
      this.clearPeaks();
      this.accelEstimator.reset();
      this.lastSpeedKmh = null;
      return;
    }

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
  }

  private speeds(nowMs: number) {
    const obd = this.obd?.connected && nowMs - this.obd.timestamp <= OBD_FRESH_MS ? this.obd : null;
    const gps = this.gps;
    const gpsSpeed = gps && nowMs - gps.timestamp <= GPS_SPEED_FRESH_MS &&
      (gps.accuracyM === null || gps.accuracyM <= MAX_SPEED_ERROR_M)
      ? nonNegativeOrNull(gps.speedKmh) : null;
    return {
      obd,
      obdSpeed: this.readObdSpeed(obd, nowMs),
      gpsSpeedKmh: gpsSpeed !== null && gpsSpeed <= MAX_GPS_SPEED_KMH ? gpsSpeed : null,
    };
  }

  /** Inspect current motion without advancing time, distance, or consuming inter-tick peaks. */
  currentSpeedKmh(nowMs: number): number {
    return this.speeds(nowMs).obdSpeed?.speedKmh ?? 0;
  }

  /** Returns measured speed when a fresh source is available, or null when motion is unknown. */
  currentMeasuredSpeedKmh(nowMs: number): number | null {
    return this.speeds(nowMs).obdSpeed?.speedKmh ?? null;
  }

  updateHeartRate(bpm: number | null, timestampMs = Date.now(), rrIntervalsMs: readonly number[] = []): void {
    if (isHeartRate(bpm)) {
      this.watch.push({ bpm, timestamp: timestampMs, rrIntervalsMs: [...rrIntervalsMs] });
    } else {
      this.watch = new WatchWindow();
    }
  }

  get hasPendingHighlight(): boolean {
    return this.highlightPending;
  }

  markNextSampleHighlight(): void {
    this.highlightPending = true;
  }

  /** Older clients may still send IMU samples. Never use them for bike dynamics. */
  updateImu(_imu: ImuSample | null): void {}

  tick(nowMs: number, watchBatch?: WatchBatch | null): TelemetrySample {
    const { obd, obdSpeed, gpsSpeedKmh } = this.speeds(nowMs);
    const gps = this.gps;
    const gpsAgeMs = gps ? nowMs - gps.timestamp : Infinity;
    const speedKmh = obdSpeed?.speedKmh ?? 0;
    const peak = this.windowPeakSpeedKmh;
    const peakRpm = this.windowPeakRpm;
    this.clearPeaks();
    // Peaks belong to this window only. Distance and acceleration use the latest poll.
    const recordedSpeed = peak && obdSpeed &&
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

    if (!obdSpeed) this.accelEstimator.reset();
    const { accelMs2, accelG } = obdSpeed
      ? this.accelEstimator.update(obdSpeed.speedKmh, obdSpeed.measuredAtMs)
      : { accelMs2: 0, accelG: 0 };

    this.accumulateDistance(obdSpeed, position, nowMs);
    this.advanceClock(nowMs);

    const rpm = this.readFreshObdNumber(obd, 'rpm', [{ pid: '010C', maxAgeMs: OBD_FRESH_MS }], nowMs);
    const heart = watchBatch === undefined ? this.watch.read(nowMs) : watchBatch;
    const rrIntervalsMs = heart?.rrIntervalsMs ?? [];
    const highlight = this.highlightPending;
    this.highlightPending = false;
    let extraPids = obd && this.rawObd ? this.extras(this.rawObd) : undefined;
    // Preserve the original BLE packet boundaries and times in the existing JSON column.
    // A held BPM has no new packets, so it never duplicates a measured beat.
    if (heart?.packets.length) {
      extraPids ??= {};
      extraPids['raw.watch'] = JSON.stringify(heart.packets);
    }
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
      gpsSpeedKmh,
      rpm: peakRpm && nowMs - peakRpm.measuredAtMs <= OBD_FRESH_MS
        ? Math.max(peakRpm.rpm, rpm ?? 0)
        : rpm,
      gear: null,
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
      lateralG: 0,
      leanAngleDeg: 0,
      distanceKm: this.distanceKm,
      segmentIndex: this.segmentIndex,
      heartRateBpm: heart?.bpm ?? null,
      hrvRrMs: rrIntervalsMs[rrIntervalsMs.length - 1] ?? null,
      rrIntervalsMs,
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
    return { speedKmh, measuredAtMs };
  }

  // The repository persists extraPids verbatim. Keep adjustment provenance alongside each
  // affected measurement so changing offsets midway through a ride remains reversible.
  private extras(raw: ObdSnapshot) {
    const extras = collectExtraPids(raw) ?? {};
    const { speedScalePct, speedOffsetKmh, rpmOffset, coolantOffsetC, voltageOffsetV } = this.calibration;
    if ((speedScalePct || speedOffsetKmh) && raw.speedKmh !== null) {
      extras['raw.speedKmh'] = raw.speedKmh;
      extras['offset.speedScalePct'] = speedScalePct;
      extras['offset.speedOffsetKmh'] = speedOffsetKmh;
    }
    for (const [field, offset] of [
      ['rpm', rpmOffset], ['coolantTempC', coolantOffsetC], ['batteryVoltage', voltageOffsetV],
    ] as const) {
      if (offset && raw[field] !== null) {
        extras['raw.' + field] = raw[field];
        extras['offset.' + field] = offset;
      }
    }
    return Object.keys(extras).length ? extras : undefined;
  }

  private accumulateDistance(speed: SpeedReading | null, position: GpsSample | null, nowMs: number) {
    const dt = this.lastTickMs === null ? 0 : nowMs - this.lastTickMs;
    const routeOnly = !this.obd;
    if (dt > 0 && dt <= MAX_INTEGRATION_GAP_MS) {
      if (speed) {
        const mean = ((this.lastSpeedKmh ?? speed.speedKmh) + speed.speedKmh) / 2;
        this.distanceKm += mean * dt / 3_600_000;
      } else if (routeOnly && position && this.lastPosition && position.speedKmh !== 0) {
        const last = this.lastPosition;
        const km = haversineDistanceKm(last.latitude, last.longitude, position.latitude, position.longitude);
        const fixDt = position.timestamp - last.timestamp;
        if (fixDt > 0 && fixDt <= GPS_POSITION_FRESH_MS && km * 3_600_000 <= MAX_GPS_SPEED_KMH * fixDt) {
          this.distanceKm += km;
        }
      }
    }
    this.lastSpeedKmh = speed?.speedKmh ?? null;
    this.lastPosition = routeOnly ? position : null;
  }

  /** Elapsed time never decreases, even if the wall clock is corrected backwards mid-ride. */
  private advanceClock(nowMs: number): void {
    if (this.lastTickMs !== null) this.elapsedMs += Math.max(0, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;
  }

  private resetMotion(): void {
    this.clearPeaks();
    this.accelEstimator.reset();
    this.lastSpeedKmh = null;
    this.lastPosition = null;
    this.watch = new WatchWindow();
    this.highlightPending = false;
  }
}
