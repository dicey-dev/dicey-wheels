import type { BikeProfile } from '@/types';

/** Simulator only. Calculate RPM for a known transmission setting. */
export function expectedRpmForGear(speedKmh: number, gear: number, profile: BikeProfile): number {
  const ratio = profile.gearRatios[gear - 1];
  if (ratio === undefined) return 0;
  const wheelRpm = (speedKmh / 3.6 / profile.rearTireCircumferenceM) * 60;
  return wheelRpm * profile.primaryRatio * profile.finalDriveRatio * ratio;
}
