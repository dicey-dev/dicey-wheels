/** Geometry and thresholds of the ride dial. Pure, so the instrument can be tested without a screen. */

/** The dial opens at the bottom: 0 sits at lower left and the scale runs 270° clockwise. */
export const DIAL_START_DEG = 135;
export const DIAL_SWEEP_DEG = 270;
/** With no live engine speed the pointer rests on its stop, just below zero. */
export const DIAL_STOP_DEG = DIAL_START_DEG - 10;

/** Shift pips light here on a dial whose shift point is 8,500 rpm, and scale with the rider's own. */
const REFERENCE_SHIFT_RPM = 8500;
const REFERENCE_PIPS_RPM = [7000, 7500, 8000] as const;

/** Full scale in thousands. 10 suits most singles and twins; higher-revving engines get more. */
export function dialMaxThousands(redlineRpm: number): number {
  return Math.max(10, Math.ceil(redlineRpm / 1000));
}

/** Where the red band begins: the last thousand before the limiter. */
export function redZoneStartRpm(redlineRpm: number): number {
  return Math.max(0, redlineRpm - 1000);
}

/** Pointer angle in SVG degrees, 0° pointing right. Null rests on the stop. */
export function needleAngle(rpm: number | null, maxRpm: number): number {
  if (rpm === null || !Number.isFinite(rpm)) return DIAL_STOP_DEG;
  return DIAL_START_DEG + DIAL_SWEEP_DEG * Math.max(0, Math.min(1, rpm / maxRpm));
}

/** Engine speeds at which the three jewels light up. */
export function shiftPipRpms(shiftRpm: number): [number, number, number] {
  const [a, b, c] = REFERENCE_PIPS_RPM.map((rpm) => (rpm / REFERENCE_SHIFT_RPM) * shiftRpm);
  return [a, b, c];
}

export interface ShiftPips {
  /** Jewels lit, 0 to 3. */
  lit: number;
  /** At the shift point all three flash crimson. */
  flash: boolean;
}

/** A null shift point means the rider turned the shift light off: the jewels stay dark. */
export function shiftPips(rpm: number | null, shiftRpm: number | null): ShiftPips {
  if (rpm === null || shiftRpm === null || shiftRpm <= 0) return { lit: 0, flash: false };
  if (rpm >= shiftRpm) return { lit: 3, flash: true };
  return { lit: shiftPipRpms(shiftRpm).filter((threshold) => rpm >= threshold).length, flash: false };
}

export interface OdometerDrums {
  /** Four whole-number drums, then the tenths drum. */
  digits: [number, number, number, number, number];
  /** Leading zeros, drawn dimmed. */
  leading: number;
}

/** Trip distance as an odometer shows it: tenths roll over, they never round up early. */
export function odometerDrums(distance: number): OdometerDrums {
  const tenths = Math.floor(Math.max(0, Number.isFinite(distance) ? distance : 0) * 10 + 1e-6) % 100_000;
  const digits = String(tenths).padStart(5, '0').split('').map(Number) as OdometerDrums['digits'];
  const firstUsed = digits.slice(0, 3).findIndex((digit) => digit !== 0);
  return { digits, leading: firstUsed === -1 ? 3 : firstUsed };
}

export function polar(center: number, radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: center + radius * Math.cos(rad), y: center + radius * Math.sin(rad) };
}

export function arcPath(center: number, radius: number, from: number, to: number): string {
  const start = polar(center, radius, from);
  const end = polar(center, radius, to);
  return `M${start.x.toFixed(2)} ${start.y.toFixed(2)}A${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}
