import type { PidCategory, PidDefinition, PidPriority, PidReading } from '@/types';
import { hex, payloads, toHex } from './frames';

export const PID_REGISTRY: Record<string, PidDefinition> = {};
export const mode01 = (code: number) => '01' + hex(code);

const byte = ([a]: number[]) => a;
const word = ([a, b]: number[]) => a * 256 + b;
const percent = ([a]: number[]) => a * 100 / 255;
const temperature = ([a]: number[]) => a - 40;
const trim = ([a]: number[]) => (a - 128) * 100 / 128;
const lambda = (b: number[]) => word(b) / 32768;
const fuels = ['Unspecified', 'Gasoline', 'Methanol', 'Ethanol', 'Diesel', 'LPG', 'CNG', 'Propane',
  'Electric', 'Bifuel gasoline', 'Bifuel methanol', 'Bifuel ethanol', 'Bifuel LPG', 'Bifuel CNG',
  'Bifuel propane', 'Bifuel electric', 'Bifuel electric/combustion', 'Hybrid gasoline', 'Hybrid ethanol',
  'Hybrid diesel', 'Hybrid electric', 'Hybrid mixed fuel', 'Hybrid regenerative', 'Bifuel diesel'];

function define(code: number, name: string, shortName: string, unit: string, category: PidCategory,
  bytes: number, formulaDescription: string, decode: PidDefinition['decode'], priority: PidPriority = 'slow') {
  const pid = mode01(code);
  PID_REGISTRY[pid] = { pid, code, name, shortName, unit, category, priority, bytes, formulaDescription, decode };
}

function pct(code: number, name: string, shortName: string, category: PidCategory, priority?: PidPriority) {
  define(code, name, shortName, '%', category, 1, '100A / 255', percent, priority);
}
function temp(code: number, name: string, shortName: string) {
  define(code, name, shortName, '°C', 'temperature', 1, 'A − 40', temperature);
}

define(0x01, 'Monitor status since clear', 'MIL', '', 'diagnostic', 4, 'MIL bit 7, DTC count bits 0–6',
  ([a]) => `MIL ${a & 128 ? 'on' : 'off'}, ${a & 127} DTCs`);
define(0x02, 'Freeze frame trouble code', 'Freeze DTC', '', 'diagnostic', 2, 'DTC bytes', toHex);
define(0x03, 'Fuel system status', 'Fuel system', '', 'fuel', 2, 'System status flags', toHex);
pct(0x04, 'Calculated engine load', 'Load', 'engine', 'fast');
temp(0x05, 'Engine coolant temperature', 'Coolant');
for (let i = 0; i < 4; i++) {
  const bank = 1 + (i >> 1);
  define(6 + i, `${i % 2 ? 'Long' : 'Short'} term fuel trim bank ${bank}`, `${i % 2 ? 'LTFT' : 'STFT'} B${bank}`,
    '%', 'fuel', 1, '100(A − 128) / 128', trim, 'medium');
}
define(0x0a, 'Fuel pressure', 'Fuel press.', 'kPa', 'fuel', 1, '3A', ([a]) => 3 * a);
define(0x0b, 'Intake manifold absolute pressure', 'MAP', 'kPa', 'air', 1, 'A', byte, 'medium');
define(0x0c, 'Engine speed', 'RPM', 'rpm', 'engine', 2, '(256A + B) / 4', b => word(b) / 4, 'fast');
define(0x0d, 'Vehicle speed', 'Speed', 'km/h', 'speed', 1, 'A', byte, 'fast');
define(0x0e, 'Ignition timing advance', 'Timing', '°', 'engine', 1, 'A / 2 − 64', ([a]) => a / 2 - 64, 'medium');
temp(0x0f, 'Intake air temperature', 'IAT');
define(0x10, 'Mass air flow', 'MAF', 'g/s', 'air', 2, '(256A + B) / 100', b => word(b) / 100, 'medium');
pct(0x11, 'Absolute throttle position', 'Throttle', 'throttle', 'fast');
define(0x12, 'Commanded secondary air', 'Air status', '', 'air', 1, 'Air status flags', toHex);
define(0x13, 'Oxygen sensors present (2 banks)', 'O₂ layout', '', 'o2', 1, 'Sensor flags', toHex);
for (let i = 0; i < 8; i++) {
  define(0x14 + i, `Oxygen sensor ${i + 1} voltage`, `O₂ ${i + 1}`, 'V', 'o2', 2, 'A / 200', ([a]) => a / 200, 'medium');
  for (const base of [0x24, 0x34]) {
    const type = base === 0x24 ? 'voltage' : 'current';
    define(base + i, `Wideband oxygen sensor ${i + 1} (${type})`, `λ ${i + 1}`, '', 'o2', 4,
      '(256A + B) / 32768', lambda, 'medium');
  }
}
define(0x1c, 'OBD standard', 'Standard', '', 'diagnostic', 1, 'Standard ID', byte);
define(0x1d, 'Oxygen sensors present (4 banks)', 'O₂ layout', '', 'o2', 1, 'Sensor flags', toHex);
define(0x1e, 'Auxiliary input status', 'Aux', '', 'diagnostic', 1, 'PTO status', ([a]) => a & 1);
define(0x1f, 'Time since engine start', 'Run time', 's', 'engine', 2, '256A + B', word);
define(0x21, 'Distance with MIL active', 'MIL dist.', 'km', 'diagnostic', 2, '256A + B', word);
define(0x22, 'Fuel rail pressure relative to manifold', 'Rail ΔP', 'kPa', 'fuel', 2, '0.079(256A + B)', b => word(b) * 0.079);
define(0x23, 'Fuel rail gauge pressure', 'Rail press.', 'kPa', 'fuel', 2, '10(256A + B)', b => word(b) * 10);
pct(0x2c, 'Commanded exhaust gas recirculation', 'EGR', 'emissions');
define(0x2d, 'EGR error', 'EGR error', '%', 'emissions', 1, '100(A − 128) / 128', trim);
pct(0x2e, 'Commanded evaporative purge', 'Purge', 'emissions');
pct(0x2f, 'Fuel tank level', 'Fuel', 'fuel');
define(0x30, 'Warm-ups since clear', 'Warm-ups', '', 'diagnostic', 1, 'A', byte);
define(0x31, 'Distance since clear', 'Since clear', 'km', 'diagnostic', 2, '256A + B', word);
define(0x32, 'Evaporative system vapor pressure', 'EVAP', 'Pa', 'emissions', 2, 'signed AB / 4',
  b => ((word(b) << 16) >> 16) / 4);
define(0x33, 'Barometric pressure', 'Baro', 'kPa', 'air', 1, 'A', byte);
['B1S1', 'B2S1', 'B1S2', 'B2S2'].forEach((label, i) =>
  define(0x3c + i, 'Catalyst temperature ' + label, 'Cat ' + label, '°C', 'emissions', 2,
    '(256A + B) / 10 − 40', b => word(b) / 10 - 40));
define(0x41, 'Monitor status this drive cycle', 'Monitors', '', 'diagnostic', 4, 'Readiness flags', toHex);
define(0x42, 'Control module voltage', 'Voltage', 'V', 'electrical', 2, '(256A + B) / 1000', b => word(b) / 1000);
define(0x43, 'Absolute load', 'Abs. load', '%', 'engine', 2, '100(256A + B) / 255', b => word(b) * 100 / 255);
define(0x44, 'Commanded equivalence ratio', 'Target λ', '', 'fuel', 2, '(256A + B) / 32768', lambda, 'medium');
pct(0x45, 'Relative throttle position', 'Rel. TPS', 'throttle', 'medium');
temp(0x46, 'Ambient air temperature', 'Ambient');
['B', 'C'].forEach((id, i) => pct(0x47 + i, 'Throttle position ' + id, 'TPS ' + id, 'throttle'));
['D', 'E', 'F'].forEach((id, i) => pct(0x49 + i, 'Accelerator pedal ' + id, 'Pedal ' + id, 'throttle'));
pct(0x4c, 'Commanded throttle actuator', 'Target TPS', 'throttle');
define(0x4d, 'Time with MIL active', 'MIL time', 'min', 'diagnostic', 2, '256A + B', word);
define(0x4e, 'Time since clear', 'Clear time', 'min', 'diagnostic', 2, '256A + B', word);
define(0x51, 'Fuel type', 'Fuel type', '', 'fuel', 1, 'Fuel ID', ([a]) => fuels[a] ?? hex(a));
pct(0x52, 'Ethanol content', 'Ethanol', 'fuel');
define(0x53, 'Absolute EVAP pressure', 'Abs. EVAP', 'kPa', 'emissions', 2, '(256A + B) / 200', b => word(b) / 200);
define(0x54, 'EVAP vapor pressure', 'EVAP', 'Pa', 'emissions', 2, '256A + B − 32767', b => word(b) - 32767);
define(0x59, 'Absolute fuel rail pressure', 'Abs. rail', 'kPa', 'fuel', 2, '10(256A + B)', b => word(b) * 10);
pct(0x5a, 'Relative accelerator pedal position', 'Rel. pedal', 'throttle');
pct(0x5b, 'Hybrid battery remaining life', 'Battery life', 'electrical');
temp(0x5c, 'Engine oil temperature', 'Oil');
define(0x5d, 'Fuel injection timing', 'Injection', '°', 'fuel', 2, '(256A + B) / 128 − 210', b => word(b) / 128 - 210);
define(0x5e, 'Engine fuel rate', 'Fuel rate', 'L/h', 'fuel', 2, '(256A + B) / 20', b => word(b) / 20, 'medium');
define(0x5f, 'Emission requirements', 'Emissions', '', 'emissions', 1, 'Emission standard ID', byte);
define(0x61, 'Driver torque demand', 'Demand', '%', 'engine', 1, 'A − 125', ([a]) => a - 125);
define(0x62, 'Actual engine torque', 'Torque', '%', 'engine', 1, 'A − 125', ([a]) => a - 125);
define(0x63, 'Engine reference torque', 'Ref. torque', 'Nm', 'engine', 2, '256A + B', word);
define(0xa6, 'Odometer', 'Odometer', 'km', 'speed', 4, 'unsigned ABCD / 10',
  b => (word(b) * 65536 + word(b.slice(2))) / 10);

export const PID_DEFINITIONS = Object.values(PID_REGISTRY);

export function decodeSupportedPidBitmask(basePidCode: number, dataBytes: number[]): string[] {
  const pids: string[] = [];
  for (let i = 0; i < 32; i++) {
    if (dataBytes[i >> 3] & (0x80 >> (i % 8))) pids.push(mode01(basePidCode + i + 1));
  }
  return pids;
}

export function parseObdHexResponse(requestedPid: string, rawResponse: string): PidReading | null {
  const pid = requestedPid.toUpperCase().replace(/\s/g, '');
  if (!/^01[0-9A-F]{2}$/.test(pid)) return null;
  const def = PID_REGISTRY[pid];
  const data = payloads(pid, rawResponse).find(b => b.length >= (def?.bytes ?? 1));
  if (!data) return null;
  const rawHex = toHex(data);
  const value = def ? def.decode(data) : rawHex;
  const numericValue = typeof value === 'number' ? value : null;
  return {
    pid, name: def?.name ?? 'PID ' + pid, shortName: def?.shortName ?? pid,
    category: def?.category ?? 'other', unit: def?.unit ?? '', value, numericValue, rawHex,
    timestamp: Date.now(), minSeen: numericValue, maxSeen: numericValue,
  };
}
