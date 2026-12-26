import type {
  BikeProfile,
  GpsSample,
  ImuSample,
  ObdSnapshot,
  PidReading,
  TelemetrySample,
} from '@/types';
import { GearEstimator } from './gearEstimator';
import { AccelEstimator, haversineDistanceKm, LeanAngleEstimator } from './kinematics';
import { hasValidPosition } from './rideStats';

/** OBD data older than this is ignored and GPS takes over. */
export const OBD_FRESH_MS = 3000;
const GPS_SPEED_FRESH_MS = 5000;
const GPS_POSITION_FRESH_MS = 10_000;
const IMU_FRESH_MS = 1000;
const MAX_POSITION_ERROR_M = 100;
const MAX_DERIVED_GPS_SPEED_KMH = 300;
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
  private obd: ObdSnapshot | null = null;
  private gps: GpsSample | null = null;
  private lastValidGps: GpsSample | null = null;
  private imu: ImuSample | null = null;
  /** Speed derived from consecutive fixes, for receivers that omit it. */
  private derivedGpsSpeedKmh: number | null = null;

  private lastTickMs: number | null = null;
  private elapsedMs = 0;
  private distanceKm = 0;
  private lastSpeedKmh = 0;
  private lastSource: SpeedReading['source'] | null = null;
  private lastPosition: { latitude: number; longitude: number } | null = null;

  constructor(bikeProfile: BikeProfile, rideId: string = '') {
    this.gearEstimator = new GearEstimator(bikeProfile);
    this.rideId = rideId;
  }

  /** Clears all state and starts the elapsed clock at `startMs` (default: the first tick). */
  start(rideId: string, startMs: number | null = null): void {
    this.rideId = rideId;
    this.obd = null;
    this.gps = null;
    this.lastValidGps = null;
    this.imu = null;
    this.derivedGpsSpeedKmh = null;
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
    this.lastTickMs = nowMs;
  }

  setRideId(rideId: string): void {
    this.rideId = rideId;
  }

  updateObd(obd: ObdSnapshot | null): void {
    this.obd = obd;
  }

  updateGps(gps: GpsSample | null): void {
    this.gps = gps;
    if (!isUsableGpsPosition(gps)) {
      this.derivedGpsSpeedKmh = null;
      return;
    }
    const previous = this.lastValidGps;
    if (previous && gps.timestamp !== previous.timestamp) {
      const dtMs = gps.timestamp - previous.timestamp;
      if (dtMs > 0 && dtMs <= GPS_POSITION_FRESH_MS) {
        const derived =
          haversineDistanceKm(
            previous.latitude,
            previous.longitude,
            gps.latitude,
            gps.longitude
          ) /
          (dtMs / 3_600_000);
        this.derivedGpsSpeedKmh =
          Number.isFinite(derived) && derived <= MAX_DERIVED_GPS_SPEED_KMH ? derived : null;
      } else {
        this.derivedGpsSpeedKmh = null;
      }
    } else if (!previous) {
      this.derivedGpsSpeedKmh = null;
    }
    this.lastValidGps = gps;
  }

  updateImu(imu: ImuSample | null): void {
    this.imu = imu;
  }

  tick(nowMs: number): TelemetrySample {
    const obd =
      this.obd && this.obd.connected && nowMs - this.obd.timestamp <= OBD_FRESH_MS
        ? this.obd
        : null;
    const gps = this.gps;
    const gpsAgeMs = gps ? nowMs - gps.timestamp : Infinity;
    const imu = this.imu && nowMs - this.imu.timestamp <= IMU_FRESH_MS ? this.imu : null;

    const obdSpeed = this.readObdSpeed(obd, nowMs);
    const gpsSpeedKmh =
      gps && gpsAgeMs <= GPS_SPEED_FRESH_MS
        ? (nonNegativeOrNull(gps.speedKmh) ?? this.derivedGpsSpeedKmh)
        : null;
    const speed: SpeedReading | null =
      obdSpeed ??
      (gps && gpsSpeedKmh !== null
        ? { source: 'gps', speedKmh: gpsSpeedKmh, measuredAtMs: gps.timestamp }
        : null);
    const speedKmh = speed?.speedKmh ?? 0;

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
    const extraPids = obd ? collectExtraPids(obd) : undefined;
    return {
      rideId: this.rideId,
      timestamp: nowMs,
      elapsedMs: this.elapsedMs,
      latitude: position ? position.latitude : null,
      longitude: position ? position.longitude : null,
      altitudeM: position ? finiteOrNull(position.altitudeM) : null,
      gpsAccuracyM: gps && gpsAgeMs <= GPS_POSITION_FRESH_MS ? finiteOrNull(gps.accuracyM) : null,
      headingDeg,
      speedKmh,
      obdSpeedKmh: obdSpeed ? obdSpeed.speedKmh : null,
      gpsSpeedKmh,
      rpm,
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
    this.gearEstimator.reset();
    this.accelEstimator.reset();
    this.leanEstimator.reset();
    this.lastSpeedKmh = 0;
    this.lastSource = null;
  }
}
