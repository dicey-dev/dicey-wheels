export type BluetoothTransportType = 'classic' | 'ble' | 'simulator';

export type ObdConnectionState =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'initializing'
  | 'connected'
  | 'error';

export interface BluetoothDeviceInfo {
  id: string;
  name: string;
  address: string;
  transport: BluetoothTransportType;
  paired?: boolean;
  rssi?: number | null;
}

export type PidCategory =
  | 'engine'
  | 'speed'
  | 'throttle'
  | 'temperature'
  | 'fuel'
  | 'electrical'
  | 'air'
  | 'o2'
  | 'emissions'
  | 'diagnostic'
  | 'other';

export type PidPriority = 'fast' | 'medium' | 'slow';

export interface PidDefinition {
  pid: string; // e.g. '010C'
  code: number; // e.g. 0x0C
  name: string;
  shortName: string;
  unit: string;
  category: PidCategory;
  priority: PidPriority;
  min?: number;
  max?: number;
  warningHigh?: number;
  warningLow?: number;
  bytes: number;
  formulaDescription: string;
  decode: (bytes: number[]) => number | string;
}

export interface PidReading {
  pid: string;
  name: string;
  shortName: string;
  value: number | string;
  numericValue: number | null;
  unit: string;
  category: PidCategory;
  rawHex: string;
  timestamp: number;
  minSeen: number | null;
  maxSeen: number | null;
}

export interface DtcCode {
  code: string;
  status: 'stored' | 'pending';
  system: 'powertrain' | 'chassis' | 'body' | 'network';
  description: string;
}

export interface EcuInfo {
  vin: string | null;
  calibrationId: string | null;
  ecuName: string | null;
  protocol: string | null;
  adapterVersion: string | null;
  batteryVoltage: number | null;
  supportedPids: string[];
  milOn: boolean;
  dtcCount: number;
}

export interface ObdSnapshot {
  timestamp: number;
  connected: boolean;
  transport: BluetoothTransportType | null;
  rpm: number | null;
  speedKmh: number | null;
  throttlePct: number | null;
  engineLoadPct: number | null;
  coolantTempC: number | null;
  intakeTempC: number | null;
  oilTempC: number | null;
  ambientTempC: number | null;
  mapKpa: number | null;
  mafGs: number | null;
  timingAdvanceDeg: number | null;
  fuelLevelPct: number | null;
  fuelRateLph: number | null;
  shortTermFuelTrimPct: number | null;
  longTermFuelTrimPct: number | null;
  lambda: number | null;
  batteryVoltage: number | null;
  barometricKpa: number | null;
  runTimeSec: number | null;
  o2Voltage: number | null;
  catalystTempC: number | null;
  rawReadings: Record<string, PidReading>;
}

export interface ObdLogEntry {
  id: string;
  timestamp: number;
  direction: 'tx' | 'rx' | 'info' | 'error';
  text: string;
}

export interface PermissionStatusReport {
  bluetoothScan: boolean;
  bluetoothConnect: boolean;
  locationFine: boolean;
  bluetoothEnabled: boolean;
}
