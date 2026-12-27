export type UnitSystem = 'metric' | 'imperial';

export type HeatmapMetric = 'speed' | 'rpm' | 'accel' | 'throttle' | 'lean' | 'coolant';

export type MapStyleId = 'dark' | 'streets' | 'satellite' | 'terrain';

export type SpeedSourcePreference = 'auto' | 'obd' | 'gps';

export type PauseReason = 'manual' | 'auto' | null;

export type WatchConnectionState =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'error';

export type HeartRateZone = 1 | 2 | 3 | 4 | 5;

export type WatchRideAction = 'pause_resume' | 'stop' | 'highlight';

export interface WatchDeviceInfo {
  id: string;
  name: string;
  address: string;
  rssi?: number | null;
  batteryPct?: number | null;
  isSimulator?: boolean;
}

export interface CalibrationOffsets {
  /** Preferred speed source: 'auto' uses calibrated OBD when fresh, else GPS. */
  speedSource: SpeedSourcePreference;
  /** Multiplicative speed calibration in percent (e.g. -5 lowers displayed speed by 5%). */
  speedScalePct: number;
  /** Additive speed offset in km/h applied after scaling. */
  speedOffsetKmh: number;
  /** Additive RPM offset (rpm). */
  rpmOffset: number;
  /** Additive coolant temperature offset (°C). */
  coolantOffsetC: number;
  /** Additive battery voltage offset (V). */
  voltageOffsetV: number;
}

export interface OverlayTelemetryPayload {
  speedText: string;
  speedUnit: string;
  gearText: string;
  rpm: number;
  redlineRpm: number;
  shiftLightRpm: number;
  coolantText: string;
  accelText: string;
  recording: boolean;
  autoPaused: boolean;
  durationText: string;
  connected: boolean;
}

export interface BikeProfile {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  displacementCc: number;
  redlineRpm: number;
  shiftLightRpm: number;
  idleRpm: number;
  maxSpeedKmh: number;
  fuelTankLiters: number;
  primaryRatio: number;
  finalDriveRatio: number;
  gearRatios: number[]; // Index 0 = 1st gear ... Index 5 = 6th gear
  rearTireCircumferenceM: number;
}

export interface GpsSample {
  latitude: number;
  longitude: number;
  altitudeM: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  accuracyM: number | null;
  timestamp: number;
}

export interface ImuSample {
  accelX: number; // m/s^2
  accelY: number; // m/s^2
  accelZ: number; // m/s^2
  gyroX: number; // rad/s
  gyroY: number; // rad/s
  gyroZ: number; // rad/s
  timestamp: number;
}

export interface TelemetrySample {
  id?: number;
  rideId: string;
  timestamp: number;
  elapsedMs: number;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  gpsAccuracyM: number | null;
  headingDeg: number | null;
  speedKmh: number;
  obdSpeedKmh: number | null;
  gpsSpeedKmh: number | null;
  rpm: number | null;
  gear: number | null; // 0 = Neutral, 1..6 = gear, null = unknown
  throttlePct: number | null;
  engineLoadPct: number | null;
  coolantTempC: number | null;
  intakeTempC: number | null;
  oilTempC: number | null;
  batteryVoltage: number | null;
  mapKpa: number | null;
  timingAdvanceDeg: number | null;
  fuelLevelPct: number | null;
  fuelRateLph: number | null;
  accelMs2: number; // positive = accel, negative = decel/braking
  accelG: number;
  lateralG: number;
  leanAngleDeg: number; // negative = left, positive = right
  distanceKm: number;
  heartRateBpm?: number | null;
  isHighlight?: boolean;
  extraPids?: Record<string, number | string>;
}

export interface PeakEvent {
  value: number;
  timestamp: number;
  elapsedMs: number;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number;
  rpm: number | null;
  gear: number | null;
}

export interface RideStats {
  distanceKm: number;
  durationMs: number;
  movingTimeMs: number;
  avgSpeedKmh: number;
  movingAvgSpeedKmh: number;
  topSpeedKmh: number;
  topSpeedEvent: PeakEvent | null;
  maxAccelMs2: number;
  maxAccelG: number;
  maxAccelEvent: PeakEvent | null;
  maxDecelMs2: number; // positive magnitude of peak deceleration (m/s^2)
  maxDecelG: number; // positive magnitude in G
  maxDecelEvent: PeakEvent | null;
  maxRpm: number | null;
  avgRpm: number | null;
  maxThrottlePct: number | null;
  avgEngineLoadPct: number | null;
  maxCoolantTempC: number | null;
  maxOilTempC: number | null;
  minBatteryVoltage: number | null;
  maxBatteryVoltage: number | null;
  maxLeanLeftDeg: number; // positive magnitude of max left lean
  maxLeanRightDeg: number; // positive magnitude of max right lean
  elevationGainM: number;
  elevationLossM: number;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  bestZeroToSixtySec: number | null;
  bestZeroToHundredSec: number | null;
  sampleCount: number;
  hasObdData: boolean;
  discoveredPidCount: number;
  avgHeartRateBpm?: number | null;
  maxHeartRateBpm?: number | null;
  caloriesKcal?: number | null;
  highlightCount?: number;
}

export interface RideSummary {
  id: string;
  title: string;
  notes: string;
  startedAt: number;
  endedAt: number | null;
  bikeId: string;
  bikeName: string;
  isDemo: boolean;
  isSample: boolean;
  stats: RideStats;
  routePreview: Array<[number, number]>; // [lat, lng] decimated polyline
}

export interface RideDetail extends RideSummary {
  samples: TelemetrySample[];
}

export interface AppSettings {
  unitSystem: UnitSystem;
  lastDeviceId: string | null;
  lastDeviceName: string | null;
  lastDeviceTransport: 'classic' | 'ble' | 'simulator' | null;
  autoReconnect: boolean;
  autoPauseEnabled: boolean;
  autoPauseSpeedKmh: number;
  autoPauseDelaySec: number;
  mapStyle: MapStyleId;
  keepScreenAwake: boolean;
  shiftLightEnabled: boolean;
  watchMirrorEnabled: boolean;
  autoConnectWatch: boolean;
  lastWatchId: string | null;
  lastWatchName: string | null;
  riderWeightKg: number;
  riderMaxHrBpm: number;
  calibration: CalibrationOffsets;
  bikeProfile: BikeProfile;
}
