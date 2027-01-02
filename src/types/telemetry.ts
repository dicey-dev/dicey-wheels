export type UnitSystem = 'metric' | 'imperial';

export type HeatmapMetric =
  | 'speed'
  | 'rpm'
  | 'accel'
  | 'throttle'
  | 'coolant'
  | 'elevation'
  | 'hr'
  | 'hrv';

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

export type WatchRideAction = 'start' | 'pause_resume' | 'stay_paused' | 'stop' | 'highlight';

export interface WatchDeviceInfo {
  id: string;
  name: string;
  address: string;
  rssi?: number | null;
  batteryPct?: number | null;
  isSimulator?: boolean;
  /** Runs the Dicey Watch app, going by its Bluetooth advertisement. */
  companion?: boolean;
  /** Dicey Watch is connected and listening for ride telemetry. */
  companionReady?: boolean;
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
  rpm: number | null;
  rpmText: string;
  redlineRpm: number;
  /** 0 while the rider has the shift light off. */
  shiftLightRpm: number;
  coolantText: string;
  accelText: string;
  hrText: string;
  recording: boolean;
  autoPaused: boolean;
  manualPaused?: boolean;
  durationText: string;
  highlightCount: number;
  connected: boolean;
  /** @deprecated Removed in v0.3.0 (no guessed gear); kept optional for bridge compat. */
  gearText?: string;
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
  /** @deprecated Always null in v0.3.0+ (no guessed gear). */
  gear: number | null;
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
  accelMs2: number; // positive = accel, negative = decel/braking (derived strictly from OBD speed)
  accelG: number;
  /** @deprecated Always 0 in v0.3.0+ (no pocket-unreliable lean/lateral G estimates). */
  lateralG: number;
  /** @deprecated Always 0 in v0.3.0+ (no pocket-unreliable lean estimates). */
  leanAngleDeg: number;
  distanceKm: number;
  /** Route segment index; increments after every pause/resume so paths break cleanly across stops. */
  segmentIndex?: number;
  heartRateBpm?: number | null;
  /** Latest measured beat-to-beat RR interval in milliseconds directly from BLE 0x2A37 (never fabricated from BPM). */
  hrvRrMs?: number | null;
  /** All measured RR intervals (ms) captured within this sample window. */
  rrIntervalsMs?: number[];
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
  /** True iff at least one direct OBD 010D vehicle speed reading was recorded. */
  hasObdSpeed?: boolean;
  discoveredPidCount: number;
  avgHeartRateBpm?: number | null;
  maxHeartRateBpm?: number | null;
  maxHrEvent?: PeakEvent | null;
  avgRrMs?: number | null;
  minRrMs?: number | null;
  maxRrMs?: number | null;
  hasRrData?: boolean;
  /** @deprecated Removed in v0.3.0 (no estimated calories). */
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
  /** Shows the floating HUD by itself when the rider leaves the app mid-ride. */
  autoHudEnabled: boolean;
  watchMirrorEnabled: boolean;
  autoConnectWatch: boolean;
  lastWatchId: string | null;
  lastWatchName: string | null;
  riderWeightKg: number;
  riderMaxHrBpm: number;
  calibration: CalibrationOffsets;
  bikeProfile: BikeProfile;
}
