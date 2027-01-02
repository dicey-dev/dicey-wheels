import { BATTERY_WARNING_V, COOLANT_WARNING_C } from '@/components/live/rideAlerts';
import type { ObdConnectionState } from '@/types';

export interface BikeHealthInput {
  state: ObdConnectionState;
  /** Stored fault codes reported by the ECU, or null before it has answered. */
  faults: number | null;
  /** Engine warning lamp. */
  milOn: boolean;
  batteryVoltage: number | null;
  coolantTempC: number | null;
}

export interface BikeHealth {
  tone: 'good' | 'warning' | 'neutral';
  text: string;
}

/** The bike's condition in one line. "Nominal" is only ever said about a bike that is answering. */
export function bikeHealth({ state, faults, milOn, batteryVoltage, coolantTempC }: BikeHealthInput): BikeHealth {
  if (state === 'error') return { tone: 'warning', text: 'Bike link lost' };
  if (state === 'connecting' || state === 'initializing') return { tone: 'neutral', text: 'Connecting to the bike…' };
  if (state !== 'connected') return { tone: 'neutral', text: 'Bike not connected' };
  if (coolantTempC !== null && coolantTempC >= COOLANT_WARNING_C) return { tone: 'warning', text: 'Coolant running hot' };
  if (faults) return { tone: 'warning', text: `${faults} fault ${faults === 1 ? 'code' : 'codes'} stored` };
  if (milOn) return { tone: 'warning', text: 'Engine warning light is on' };
  if (batteryVoltage !== null && batteryVoltage < BATTERY_WARNING_V) {
    return { tone: 'warning', text: `Low battery · ${batteryVoltage.toFixed(1)} V` };
  }
  return { tone: 'good', text: 'All systems nominal' };
}
