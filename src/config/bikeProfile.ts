import {
  AppSettings,
  BikeProfile,
  CalibrationOffsets,
  HeartRateZone,
  ObdSnapshot,
  UnitSystem,
} from '@/types';

/**
 * Default 400cc single-cylinder 6-speed motorcycle profile.
 * Riders can adjust calibration offsets or customize values for their bike.
 */
export const DEFAULT_BIKE_PROFILE: BikeProfile = {
  id: 'default-400-single',
  name: '400cc Single (6-Speed)',
  make: 'Generic',
  model: '400cc Single',
  year: 2025,
  displacementCc: 398,
  redlineRpm: 9500,
  shiftLightRpm: 8500,
  idleRpm: 1450,
  maxSpeedKmh: 165,
  fuelTankLiters: 13.0,
  primaryRatio: 2.839,
  finalDriveRatio: 3.071,
  gearRatios: [2.833, 1.933, 1.421, 1.143, 0.957, 0.84],
  rearTireCircumferenceM: 2.03,
};

export const DEFAULT_CALIBRATION_OFFSETS: CalibrationOffsets = {
  speedSource: 'obd',
  speedScalePct: 0,
  speedOffsetKmh: 0,
  rpmOffset: 0,
  coolantOffsetC: 0,
  voltageOffsetV: 0,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  unitSystem: 'metric',
  lastDeviceId: null,
  lastDeviceName: null,
  lastDeviceTransport: null,
  autoReconnect: true,
  autoPauseEnabled: true,
  autoPauseSpeedKmh: 3.0,
  autoPauseDelaySec: 8,
  mapStyle: 'dark',
  keepScreenAwake: true,
  shiftLightEnabled: true,
  autoHudEnabled: false,
  watchMirrorEnabled: true,
  autoConnectWatch: true,
  lastWatchId: null,
  lastWatchName: null,
  riderWeightKg: 75,
  riderMaxHrBpm: 190,
  calibration: DEFAULT_CALIBRATION_OFFSETS,
  bikeProfile: DEFAULT_BIKE_PROFILE,
};

export function computeHeartRateZone(
  bpm: number | null | undefined,
  maxHrBpm = 190
): HeartRateZone | null {
  if (bpm === null || bpm === undefined || !Number.isFinite(bpm) || bpm <= 30) {
    return null;
  }
  const pct = bpm / Math.max(120, maxHrBpm);
  if (pct < 0.6) return 1;
  if (pct < 0.7) return 2;
  if (pct < 0.8) return 3;
  if (pct < 0.9) return 4;
  return 5;
}

export const KMH_TO_MPH = 0.621371;
export const KM_TO_MI = 0.621371;
export const M_TO_FT = 3.28084;
export const GRAVITY_MS2 = 9.80665;

export function applySpeedCalibration(
  rawSpeedKmh: number | null,
  cal: CalibrationOffsets = DEFAULT_CALIBRATION_OFFSETS
): number | null {
  if (rawSpeedKmh === null || !Number.isFinite(rawSpeedKmh)) return null;
  if (rawSpeedKmh < 0.5) return 0;
  const scaled = rawSpeedKmh * (1 + cal.speedScalePct / 100) + cal.speedOffsetKmh;
  return Math.max(0, scaled);
}

export function applyCalibrationToSnapshot(
  snapshot: ObdSnapshot,
  cal: CalibrationOffsets = DEFAULT_CALIBRATION_OFFSETS
): ObdSnapshot {
  if (
    cal.speedScalePct === 0 &&
    cal.speedOffsetKmh === 0 &&
    cal.rpmOffset === 0 &&
    cal.coolantOffsetC === 0 &&
    cal.voltageOffsetV === 0
  ) {
    return snapshot;
  }
  return {
    ...snapshot,
    speedKmh: applySpeedCalibration(snapshot.speedKmh, cal),
    rpm:
      snapshot.rpm !== null && Number.isFinite(snapshot.rpm)
        ? Math.max(0, snapshot.rpm + cal.rpmOffset)
        : snapshot.rpm,
    coolantTempC:
      snapshot.coolantTempC !== null && Number.isFinite(snapshot.coolantTempC)
        ? snapshot.coolantTempC + cal.coolantOffsetC
        : snapshot.coolantTempC,
    batteryVoltage:
      snapshot.batteryVoltage !== null && Number.isFinite(snapshot.batteryVoltage)
        ? Math.max(0, snapshot.batteryVoltage + cal.voltageOffsetV)
        : snapshot.batteryVoltage,
  };
}

export function convertSpeed(kmh: number, units: UnitSystem): number {
  return units === 'imperial' ? kmh * KMH_TO_MPH : kmh;
}

export function speedUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'mph' : 'km/h';
}

export function convertDistance(km: number, units: UnitSystem): number {
  return units === 'imperial' ? km * KM_TO_MI : km;
}

export function distanceUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'mi' : 'km';
}

export function convertTemp(celsius: number, units: UnitSystem): number {
  return units === 'imperial' ? (celsius * 9) / 5 + 32 : celsius;
}

export function tempUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? '°F' : '°C';
}

export function convertElevation(meters: number, units: UnitSystem): number {
  return units === 'imperial' ? meters * M_TO_FT : meters;
}

export function elevationUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'ft' : 'm';
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/** "1h 12m", "41m" or "48s": how long a finished ride took, not a running clock. */
export function shortDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export function formatGear(gear: number | null | undefined): string {
  if (gear === null || gear === undefined) return '—';
  if (gear === 0) return 'N';
  return String(gear);
}
