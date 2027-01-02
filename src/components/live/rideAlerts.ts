import type { RideRecorderState } from '@/telemetry/rideRecorder';
import type { PauseReason } from '@/types';

export const COOLANT_WARNING_C = 104;
export const COOLANT_DANGER_C = 112;
export const BATTERY_WARNING_V = 12.2;

export type RideNoticeKind = 'saveFailed' | 'coolant' | 'disconnected' | 'battery' | 'paused' | 'autoPaused';

export interface RideNotice {
  kind: RideNoticeKind;
  /** Warnings are orange and ask for attention; neutral notices only explain the state. */
  tone: 'warning' | 'neutral';
  text: string;
}

export interface RideNoticeInput {
  recorderState: RideRecorderState;
  pauseReason: PauseReason;
  saveFailed: boolean;
  bikeConnected: boolean;
  /** The bike delivered data during this ride, so its absence now is a fault and not a choice. */
  bikeSeenThisRide: boolean;
  coolantTempC: number | null;
  /** Coolant as the rider reads it, unit included. */
  coolantText: string;
  batteryVoltage: number | null;
}

/** The one line worth showing above the dial. Null while everything is normal. */
export function rideNotice(input: RideNoticeInput): RideNotice | null {
  const { recorderState, pauseReason, bikeConnected, coolantTempC, batteryVoltage } = input;
  if (input.saveFailed) {
    return { kind: 'saveFailed', tone: 'warning', text: 'Not saved yet · kept on this phone' };
  }
  if (bikeConnected && coolantTempC !== null && coolantTempC >= COOLANT_WARNING_C) {
    return { kind: 'coolant', tone: 'warning', text: `Coolant ${input.coolantText} · High` };
  }
  if (recorderState === 'paused') {
    // Ignition off is why a ride pauses itself. That is expected, so it never looks like a fault.
    return pauseReason === 'auto'
      ? { kind: 'autoPaused', tone: 'neutral', text: 'Paused · Resumes with ignition' }
      : { kind: 'paused', tone: 'neutral', text: 'Paused' };
  }
  if (recorderState === 'recording' && !bikeConnected && input.bikeSeenThisRide) {
    return { kind: 'disconnected', tone: 'warning', text: 'Bike disconnected' };
  }
  if (bikeConnected && batteryVoltage !== null && batteryVoltage < BATTERY_WARNING_V) {
    return { kind: 'battery', tone: 'warning', text: `Low battery · ${batteryVoltage.toFixed(1)} V` };
  }
  return null;
}
