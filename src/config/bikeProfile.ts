import { AppSettings, BikeProfile, UnitSystem } from '@/types';

/**
 * 2025 Triumph Scrambler 400X (398.15cc TR-series single, Euro 5+ Bosch ECU)
 * Factory transmission & tire parameters used for RPM/Speed gear estimation
 * and cockpit redline / shift-light indicators.
 */
export const SCRAMBLER_400X_PROFILE: BikeProfile = {
  id: 'triumph-scrambler-400x-2025',
  name: 'Triumph Scrambler 400X (2025)',
  make: 'Triumph',
  model: 'Scrambler 400X',
  year: 2025,
  displacementCc: 398,
  redlineRpm: 9500,
  shiftLightRpm: 8500,
  idleRpm: 1450,
  maxSpeedKmh: 165,
  fuelTankLiters: 13.0,
  primaryRatio: 2.517, // 73 / 29
  finalDriveRatio: 3.071, // 43T / 14T (Scrambler 400X factory sprocket ratio)
  gearRatios: [3.0, 2.0, 1.5, 1.2, 1.0, 0.857],
  rearTireCircumferenceM: 2.06, // 140/80-17 Metzeler Karoo Street
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  unitSystem: 'metric',
  lastDeviceId: null,
  lastDeviceName: null,
  lastDeviceTransport: null,
  autoReconnect: true,
  keepScreenAwake: true,
  shiftLightEnabled: true,
  bikeProfile: SCRAMBLER_400X_PROFILE,
};

export const KMH_TO_MPH = 0.621371;
export const KM_TO_MI = 0.621371;
export const M_TO_FT = 3.28084;
export const GRAVITY_MS2 = 9.80665;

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

export function formatGear(gear: number | null | undefined): string {
  if (gear === null || gear === undefined) return '—';
  if (gear === 0) return 'N';
  return String(gear);
}
