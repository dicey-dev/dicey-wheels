import type { DtcCode } from '@/types';
import { hex, payloads } from './frames';

export const DTC_CATALOG: Record<string, string> = {
  P0030: 'Oxygen sensor heater control circuit (bank 1, sensor 1)',
  P0068: 'MAP/MAF and throttle position correlation',
  P0100: 'Mass air flow circuit',
  P0105: 'Manifold or barometric pressure circuit',
  P0106: 'Manifold pressure sensor range/performance',
  P0107: 'Manifold pressure circuit low',
  P0108: 'Manifold pressure circuit high',
  P0110: 'Intake air temperature sensor circuit',
  P0112: 'Intake air temperature circuit low',
  P0113: 'Intake air temperature circuit high',
  P0115: 'Coolant temperature sensor circuit',
  P0117: 'Coolant temperature circuit low',
  P0118: 'Coolant temperature circuit high',
  P0120: 'Throttle position sensor A circuit',
  P0122: 'Throttle position sensor A circuit low',
  P0123: 'Throttle position sensor A circuit high',
  P0128: 'Coolant below thermostat regulating temperature',
  P0130: 'Oxygen sensor circuit (bank 1, sensor 1)',
  P0131: 'Oxygen sensor low voltage (bank 1, sensor 1)',
  P0132: 'Oxygen sensor high voltage (bank 1, sensor 1)',
  P0133: 'Slow oxygen sensor response (bank 1, sensor 1)',
  P0134: 'No oxygen sensor activity (bank 1, sensor 1)',
  P0135: 'Oxygen sensor heater circuit (bank 1, sensor 1)',
  P0136: 'Oxygen sensor circuit (bank 1, sensor 2)',
  P0171: 'Mixture too lean (bank 1)',
  P0172: 'Mixture too rich (bank 1)',
  P0201: 'Injector circuit (cylinder 1)',
  P0217: 'Engine overtemperature',
  P0230: 'Fuel pump primary circuit',
  P0300: 'Random or multiple cylinder misfire',
  P0301: 'Cylinder 1 misfire',
  P0325: 'Knock sensor 1 circuit',
  P0335: 'Crankshaft position sensor A circuit',
  P0340: 'Camshaft position sensor A circuit',
  P0351: 'Ignition coil A primary/secondary circuit',
  P0420: 'Catalyst efficiency below threshold (bank 1)',
  P0443: 'Evaporative purge valve circuit',
  P0460: 'Fuel level sensor A circuit',
  P0480: 'Cooling fan 1 control circuit',
  P0500: 'Vehicle speed sensor A',
  P0505: 'Idle control system',
  P0560: 'System voltage malfunction',
  P0562: 'System voltage low',
  P0563: 'System voltage high',
  P0606: 'Engine control module processor fault',
  P2101: 'Throttle actuator control motor range/performance',
  P2135: 'Throttle position sensor A/B voltage correlation',
  U0001: 'High speed CAN communication bus',
  U0100: 'Lost communication with engine control module',
  U0121: 'Lost communication with ABS control module',
  U0155: 'Lost communication with instrument cluster',
};

export function decodeDtcs(raw: string, status: DtcCode['status'] = 'stored'): DtcCode[] {
  const codes = new Map<string, DtcCode>();
  for (const data of payloads(status === 'stored' ? '03' : '07', raw)) {
    // CAN includes a count before the pairs. Older protocols supply only pairs.
    const counted = data.length % 2 === 1;
    const end = counted ? Math.min(1 + 2 * data[0], data.length) : data.length;
    for (let i = counted ? 1 : 0; i + 1 < end; i += 2) {
      const a = data[i], b = data[i + 1];
      if (!a && !b) continue;
      const group = a >> 6;
      const code = 'PCBU'[group] + hex(a & 63) + hex(b);
      const system = (['powertrain', 'chassis', 'body', 'network'] as const)[group];
      const description = DTC_CATALOG[code] ?? 'No description available. Consult the service manual.';
      codes.set(code, { code, system, status, description });
    }
  }
  return [...codes.values()];
}
