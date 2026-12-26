import type { BikeProfile } from '@/types';

/** Relative deviation from a gear's theoretical ratio that is still accepted. */
export const DEFAULT_GEAR_TOLERANCE = 0.14;

/** Below this speed a running engine is reported as Neutral. */
export const STATIONARY_SPEED_KMH = 3;

/** Below this engine speed the engine is considered stopped / cranking. */
const ENGINE_RUNNING_RPM = 300;

/** How much closer (relative error) a neighbouring gear must be to displace the current one. */
const GEAR_SWITCH_MARGIN = 0.025;

/** Theoretical engine speed for a gear (1-based) at a given road speed with the clutch engaged. */
export function expectedRpmForGear(speedKmh: number, gear: number, profile: BikeProfile): number {
  const ratio = profile.gearRatios[gear - 1];
  if (ratio === undefined) return 0;
  const wheelRpm = (speedKmh / 3.6 / profile.rearTireCircumferenceM) * 60;
  return wheelRpm * profile.primaryRatio * profile.finalDriveRatio * ratio;
}

/** Gearbox-only ratio implied by the current rpm and road speed, or null when undefined. */
export function computeGearboxRatio(
  rpm: number,
  speedKmh: number,
  profile: BikeProfile
): number | null {
  const wheelRpm = (speedKmh / 3.6 / profile.rearTireCircumferenceM) * 60;
  const ratio = rpm / (wheelRpm * profile.primaryRatio * profile.finalDriveRatio);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

function gearError(ratio: number, gear: number, profile: BikeProfile): number {
  const nominal = profile.gearRatios[gear - 1];
  return Math.abs(ratio - nominal) / nominal;
}

/**
 * Stateless gear estimate.
 *
 * @returns `0` for Neutral (stationary, engine running), `1..n` for an engaged gear,
 *   `null` when the clutch is pulled / slipping or the inputs are unusable.
 */
export function estimateGear(
  rpm: number | null,
  speedKmh: number | null,
  profile: BikeProfile,
  tolerance: number = DEFAULT_GEAR_TOLERANCE
): number | null {
  if (rpm === null || speedKmh === null) return null;
  if (!Number.isFinite(rpm) || !Number.isFinite(speedKmh)) return null;
  if (rpm < ENGINE_RUNNING_RPM) return null;
  if (speedKmh < STATIONARY_SPEED_KMH) return 0;

  const ratio = computeGearboxRatio(rpm, speedKmh, profile);
  if (ratio === null) return null;

  let best: number | null = null;
  let bestError = Infinity;
  for (let gear = 1; gear <= profile.gearRatios.length; gear++) {
    const error = gearError(ratio, gear, profile);
    if (error < bestError) {
      best = gear;
      bestError = error;
    }
  }
  return bestError <= tolerance ? best : null;
}

export interface GearEstimatorOptions {
  tolerance?: number;
  /** A new gear must persist this long before it is reported. */
  debounceMs?: number;
  /** The last gear is held this long when the ratio stops matching (clutch pulled mid-shift). */
  clutchHoldMs?: number;
  /**
   * Updates further apart than this are treated as independent observations and reported
   * immediately; waiting for a second one would only make a ~1 Hz log lag behind the bike.
   */
  sparseUpdateMs?: number;
}

/** Stateful gear estimate with debouncing and hysteresis for a jitter-free display. */
export class GearEstimator {
  private readonly tolerance: number;
  private readonly debounceMs: number;
  private readonly clutchHoldMs: number;
  private readonly sparseUpdateMs: number;

  private current: number | null = null;
  private candidate: number | null = null;
  private candidateSinceMs = 0;
  private lastUpdateMs: number | null = null;

  constructor(
    private readonly profile: BikeProfile,
    options: GearEstimatorOptions = {}
  ) {
    this.tolerance = options.tolerance ?? DEFAULT_GEAR_TOLERANCE;
    this.debounceMs = options.debounceMs ?? 250;
    this.clutchHoldMs = options.clutchHoldMs ?? 600;
    this.sparseUpdateMs = options.sparseUpdateMs ?? 800;
  }

  update(rpm: number | null, speedKmh: number | null, nowMs: number): number | null {
    const sinceLast = this.lastUpdateMs === null ? Infinity : nowMs - this.lastUpdateMs;
    this.lastUpdateMs = nowMs;

    const observed = this.applyHysteresis(rpm, speedKmh);
    if (observed === this.current) {
      this.candidate = observed;
      this.candidateSinceMs = nowMs;
      return this.current;
    }

    // First reading, sparse readings, or a clock that jumped backwards.
    if (sinceLast >= this.sparseUpdateMs || sinceLast < 0) {
      return this.commit(observed, nowMs);
    }

    if (observed !== this.candidate) {
      this.candidate = observed;
      this.candidateSinceMs = nowMs;
      return this.current;
    }

    const requiredMs = observed === null ? this.clutchHoldMs : this.debounceMs;
    return nowMs - this.candidateSinceMs >= requiredMs
      ? this.commit(observed, nowMs)
      : this.current;
  }

  getGear(): number | null {
    return this.current;
  }

  reset(): void {
    this.current = null;
    this.candidate = null;
    this.candidateSinceMs = 0;
    this.lastUpdateMs = null;
  }

  private commit(gear: number | null, nowMs: number): number | null {
    this.current = gear;
    this.candidate = gear;
    this.candidateSinceMs = nowMs;
    return gear;
  }

  /** Keeps the current gear when a neighbour is only marginally a better match. */
  private applyHysteresis(rpm: number | null, speedKmh: number | null): number | null {
    const observed = estimateGear(rpm, speedKmh, this.profile, this.tolerance);
    if (!observed || !this.current || observed === this.current) return observed;

    const ratio = computeGearboxRatio(rpm as number, speedKmh as number, this.profile);
    if (ratio === null) return observed;
    const currentError = gearError(ratio, this.current, this.profile);
    const observedError = gearError(ratio, observed, this.profile);
    const currentStillPlausible =
      currentError <= this.tolerance && currentError - observedError < GEAR_SWITCH_MARGIN;
    return currentStillPlausible ? this.current : observed;
  }
}
