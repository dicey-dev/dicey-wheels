import type { BikeProfile } from '@/types';

/** Calculate RPM for a known transmission setting. */
export function expectedRpmForGear(speedKmh: number, gear: number, profile: BikeProfile): number {
  const ratio = profile.gearRatios[gear - 1];
  if (ratio === undefined) return 0;
  const wheelRpm = (speedKmh / 3.6 / profile.rearTireCircumferenceM) * 60;
  return wheelRpm * profile.primaryRatio * profile.finalDriveRatio * ratio;
}

/** Below this the clutch is usually slipping and a 1 km/h speed step moves the ratio too far. */
const MIN_GEAR_SPEED_KMH = 8;
/** Widest miss still accepted, as a fraction of the engine speed expected in that gear. */
const MAX_GEAR_ERROR = 0.09;

/**
 * Gear implied by measured engine and road speed. Null when either reading is missing, when the
 * bike is too slow, or when no gear fits (clutch in, shifting, or a profile for another bike).
 */
export function estimateGear(
  speedKmh: number | null | undefined,
  rpm: number | null | undefined,
  profile: BikeProfile
): number | null {
  if (speedKmh == null || rpm == null || !Number.isFinite(speedKmh) || !Number.isFinite(rpm)) return null;
  if (speedKmh < MIN_GEAR_SPEED_KMH || rpm < profile.idleRpm * 0.9) return null;
  let best: number | null = null;
  let bestError = MAX_GEAR_ERROR;
  for (let gear = 1; gear <= profile.gearRatios.length; gear++) {
    const expected = expectedRpmForGear(speedKmh, gear, profile);
    if (expected <= 0) continue;
    const error = Math.abs(rpm / expected - 1);
    if (error <= bestError) {
      best = gear;
      bestError = error;
    }
  }
  return best;
}
