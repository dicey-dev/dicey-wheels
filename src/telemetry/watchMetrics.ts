import type { PauseReason, RideStats, TelemetrySample, UnitSystem } from '@/types';
import {
  convertDistance, convertSpeed, convertTemp, distanceUnitLabel, formatDuration,
  formatGear, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';

export const HEART_RATE_FRESH_MS = 10_000;

export function isHeartRate(bpm: number | null | undefined): bpm is number {
  return bpm != null && Number.isInteger(bpm) && bpm > 25 && bpm <= 240;
}

/** Bluetooth SIG 0x2A37. Energy expenditure and RR intervals follow the BPM field. */
export function decodeHeartRate(packet: Uint8Array | readonly number[]): number | null {
  if (packet.length < 2) return null;
  const wide = (packet[0] & 1) !== 0;
  if (wide && packet.length < 3) return null;
  const bpm = packet[1] + (wide ? packet[2] * 256 : 0);
  return isHeartRate(bpm) ? bpm : null;
}

/** A rough Keytel-style estimate. No age or sex is stored, so average both models at age 35. */
export function estimateRideCalories(bpm: number, durationMs: number, weightKg = 75): number {
  const weight = Number.isFinite(weightKg) && weightKg > 0 ? Math.min(weightKg, 250) : 75;
  const maleKj = -55.0969 + 0.6309 * bpm + 0.1988 * weight + 0.2017 * 35;
  const femaleKj = -20.4022 + 0.4472 * bpm - 0.1263 * weight + 0.074 * 35;
  const kcalPerMinute = Math.max(1, Math.min(15, (maleKj + femaleKj) / 2 / 4.184));
  return Math.round(kcalPerMinute * (durationMs / 60_000));
}

export function simulatedWatchBpm(
  speedKmh: number, rpm: number | null, leanAngleDeg: number, now: number, previous: number | null
): number {
  const effort = speedKmh * 0.34 + (rpm ?? 0) / 400 + Math.abs(leanAngleDeg) * 0.42;
  const target = 92 + effort + 3 * Math.sin(now / 5500);
  const bpm = previous === null ? target : previous + (target - previous) * 0.3;
  return Math.round(Math.min(154, Math.max(92, bpm)));
}

export function formatWatchNotification(
  sample: Pick<TelemetrySample, 'speedKmh' | 'gear' | 'rpm' | 'coolantTempC' | 'heartRateBpm'>,
  stats: Pick<RideStats, 'durationMs' | 'distanceKm'>,
  pauseReason: PauseReason,
  units: UnitSystem = 'metric'
): { title: string; subtitle: string } {
  const distance = `${convertDistance(stats.distanceKm, units).toFixed(1)} ${distanceUnitLabel(units)}`;
  const { gear, rpm, coolantTempC, heartRateBpm } = sample;
  const title = [`${Math.round(convertSpeed(sample.speedKmh, units))} ${speedUnitLabel(units)}`];
  if (gear !== null) title.push(gear === 0 ? 'N' : `G${formatGear(gear)}`);
  if (rpm !== null) title.push(`${Math.round(rpm).toLocaleString('en-US')} RPM`);
  const subtitle = pauseReason ? [] : [distance];
  subtitle.push(formatDuration(stats.durationMs));
  if (coolantTempC !== null) {
    subtitle.push(`${Math.round(convertTemp(coolantTempC, units))}${tempUnitLabel(units)}`);
  }
  if (isHeartRate(heartRateBpm)) subtitle.push(`♥ ${heartRateBpm} bpm`);
  return {
    title: pauseReason ? `${pauseReason === 'auto' ? 'AUTO-PAUSED' : 'PAUSED'} · ${distance}` : title.join(' · '),
    subtitle: subtitle.join(' · '),
  };
}
