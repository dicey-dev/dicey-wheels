import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform, PermissionsAndroid } from 'react-native';
import * as Location from 'expo-location';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  AppSettings,
  BluetoothDeviceInfo,
  DtcCode,
  EcuInfo,
  GpsSample,
  HeartRateZone,
  ImuSample,
  ObdConnectionState,
  ObdLogEntry,
  ObdSnapshot,
  PauseReason,
  RideDetail,
  RideStats,
  RideSummary,
  TelemetrySample,
  WatchConnectionState,
  WatchDeviceInfo,
} from '@/types';
import {
  applyCalibrationToSnapshot,
  convertSpeed,
  convertTemp,
  DEFAULT_APP_SETTINGS,
  formatDuration,
  formatGear,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { useWatch } from './useWatch';
import { formatWatchNotification } from '@/telemetry/watchMetrics';
import { AutoConnectSupervisor } from './autoConnect';
import { obdManager } from '@/obd';
import ObdBluetooth, { isAvailable } from '@modules/obd-bluetooth';
import {
  createEmptyRideStats,
  estimateGear,
  OBD_FRESH_MS,
  RideRecorder,
  RideRecorderState,
  SensorFusionEngine,
} from '@/telemetry';
import {
  rideRepository,
  seedSampleRideIfEmpty,
  settingsRepository,
} from '@/storage';

export type GpsLockStatus = 'idle' | 'searching' | 'locked' | 'denied' | 'simulated';

export interface AppContextValue {
  // Initialization
  ready: boolean;

  // Settings & bike profile
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;

  // OBD2 Bluetooth & Protocol
  obdState: ObdConnectionState;
  obdDevice: BluetoothDeviceInfo | null;
  rawObdSnapshot: ObdSnapshot;
  obdSnapshot: ObdSnapshot;
  autoConnectActive: boolean;
  autoConnectStatus: string | null;
  ecuInfo: EcuInfo | null;
  obdLogs: ObdLogEntry[];
  connectDevice: (device: BluetoothDeviceInfo) => Promise<void>;
  connectSimulator: () => Promise<void>;
  disconnectObd: () => Promise<void>;
  requestBluetoothPermissions: () => Promise<boolean>;
  sendRawObdCommand: (cmd: string) => Promise<string>;
  readDtcs: () => Promise<DtcCode[]>;
  clearDtcs: () => Promise<boolean>;

  // Android floating HUD
  overlaySupported: boolean;
  overlayPermissionGranted: boolean;
  overlayVisible: boolean;
  toggleOverlay: () => Promise<boolean>;
  requestOverlayPermission: () => Promise<void>;
  refreshOverlayPermission: () => Promise<boolean>;

  // Live fused telemetry & phone sensors
  gpsSample: GpsSample | null;
  gpsStatus: GpsLockStatus;
  liveSample: TelemetrySample | null;
  requestLocationPermission: () => Promise<boolean>;

  // Ride recording
  recorderState: RideRecorderState;
  pauseReason: PauseReason;
  activeRideSamples: TelemetrySample[];
  activeRideStats: RideStats;
  startRide: (title?: string) => Promise<string>;
  pauseRide: () => void;
  resumeRide: () => void;
  stayPaused: () => void;
  stopRide: (titleOverride?: string) => Promise<RideDetail | null>;
  discardActiveRide: () => Promise<void>;

  // Samsung Galaxy Watch 7 & Android Watch / Wear OS
  watchState: WatchConnectionState;
  watchDevice: WatchDeviceInfo | null;
  heartRateBpm: number | null;
  hrvRrMs: number | null;
  hasRrData: boolean;
  watchBatteryPct: number | null;
  heartRateZone: HeartRateZone | null;
  discoveredWatches: WatchDeviceInfo[];
  scanWatches: () => Promise<WatchDeviceInfo[]>;
  stopWatchScan: () => Promise<void>;
  connectWatch: (device: WatchDeviceInfo) => Promise<void>;
  disconnectWatch: () => Promise<void>;
  markRideHighlight: () => void;
  rideHighlightsCount: number;

  // Saved rides
  rides: RideSummary[];
  ridesLoading: boolean;
  refreshRides: () => Promise<void>;
  deleteRide: (id: string) => Promise<void>;
  updateRideMeta: (
    id: string,
    patch: { title?: string; notes?: string }
  ) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const overlaySupported = Platform.OS === 'android' && isAvailable && typeof ObdBluetooth.showOverlay === 'function';
const KEEP_AWAKE_TAG = 'dicey-wheels-ride';

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const settingsRef = useRef<AppSettings>(DEFAULT_APP_SETTINGS);

  const [obdState, setObdState] = useState<ObdConnectionState>(obdManager.getState());
  const [obdDevice, setObdDevice] = useState<BluetoothDeviceInfo | null>(
    obdManager.getDevice()
  );
  const [rawObdSnapshot, setRawObdSnapshot] = useState<ObdSnapshot>(
    obdManager.getSnapshot()
  );
  const obdSnapshot = useMemo(
    () => applyCalibrationToSnapshot(rawObdSnapshot, settings.calibration),
    [rawObdSnapshot, settings.calibration]
  );
  const [autoConnectStatus, setAutoConnectStatus] = useState<string | null>(null);
  const [supervisor] = useState(() => new AutoConnectSupervisor(obdManager, setAutoConnectStatus));
  const autoConnectActive = autoConnectStatus !== null && obdState !== 'scanning' && obdState !== 'connected';
  const [overlayPermissionGranted, setOverlayPermissionGranted] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [ecuInfo, setEcuInfo] = useState<EcuInfo | null>(obdManager.getEcuInfo());
  const [obdLogs, setObdLogs] = useState<ObdLogEntry[]>(obdManager.getLogs());

  const [gpsSample, setGpsSample] = useState<GpsSample | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsLockStatus>('idle');
  const [liveSample, setLiveSample] = useState<TelemetrySample | null>(null);

  const [recorderState, setRecorderState] = useState<RideRecorderState>('idle');
  const [pauseReason, setPauseReason] = useState<PauseReason>(null);
  const [activeRideSamples, setActiveRideSamples] = useState<TelemetrySample[]>([]);
  const [activeRideStats, setActiveRideStats] = useState<RideStats>(
    createEmptyRideStats()
  );

  const [rides, setRides] = useState<RideSummary[]>([]);
  const [ridesLoading, setRidesLoading] = useState(true);

  // Refs for high-frequency tick loop without re-subscribing
  const rawObdRef = useRef<ObdSnapshot>(rawObdSnapshot);
  const gpsRef = useRef<GpsSample | null>(null);
  const imuRef = useRef<ImuSample>({
    accelX: 0,
    accelY: 0,
    accelZ: 9.80665,
    gyroX: 0,
    gyroY: 0,
    gyroZ: 0,
    timestamp: Date.now(),
  });
  const liveFusionRef = useRef<SensorFusionEngine>(
    new SensorFusionEngine(DEFAULT_APP_SETTINGS.bikeProfile)
  );
  const recorderRef = useRef<RideRecorder>(new RideRecorder(rideRepository));
  const locationSubRef = useRef<Location.LocationSubscription | null>(null);
  const lastTickAtRef = useRef<number>(0);
  const lastLeanRef = useRef(0);
  const lastMirrorRef = useRef<{ timestamp: number; pauseReason: PauseReason } | null>(null);

  const syncRecorderState = useCallback(() => {
    setRecorderState(recorderRef.current.getState());
    setPauseReason(recorderRef.current.getPauseReason());
  }, []);

  const refreshRides = useCallback(async () => {
    setRidesLoading(true);
    try {
      const list = await rideRepository.listRides();
      setRides(list);
    } catch (err) {
      console.warn('[AppProvider] Failed to list rides', err);
    } finally {
      setRidesLoading(false);
    }
  }, []);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next: AppSettings = {
      ...settingsRef.current,
      ...patch,
      bikeProfile: patch.bikeProfile
        ? { ...settingsRef.current.bikeProfile, ...patch.bikeProfile }
        : settingsRef.current.bikeProfile,
    };
    settingsRef.current = next;
    setSettings(next);
    if (patch.bikeProfile) {
      liveFusionRef.current = new SensorFusionEngine(next.bikeProfile, 'live-preview', next.calibration);
      liveFusionRef.current.start('live-preview', Date.now());
    } else if (patch.calibration) {
      liveFusionRef.current.setCalibration(next.calibration);
    }
    if (patch.calibration) recorderRef.current.setCalibration(next.calibration);
    if (patch.autoPauseEnabled !== undefined || patch.autoPauseSpeedKmh !== undefined ||
        patch.autoPauseDelaySec !== undefined) {
      recorderRef.current.setAutoPauseConfig({
        enabled: next.autoPauseEnabled,
        speedKmh: next.autoPauseSpeedKmh,
        delaySec: next.autoPauseDelaySec,
      });
      syncRecorderState();
    }
    await settingsRepository.saveSettings(next);
  }, [syncRecorderState]);

  const requestBluetoothPermissions = useCallback(async (includeLocation = true): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    try {
      const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : 31;
      const perms =
        apiLevel >= 31
          ? [
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
              ...(includeLocation ? [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] : []),
            ]
          : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
      const result = await PermissionsAndroid.requestMultiple(perms);
      return Object.values(result).every(
        (status) => status === PermissionsAndroid.RESULTS.GRANTED
      );
    } catch {
      return false;
    }
  }, []);

  const {
    readHeartRate, watchState, watchDevice, heartRateBpm, watchBatteryPct, heartRateZone,
    discoveredWatches, scanWatches, stopWatchScan, connectWatch, disconnectWatch,
  } = useWatch(
    ready, obdState === 'connected' && obdDevice?.transport === 'simulator',
    settings, updateSettings, requestBluetoothPermissions
  );

  const startLocationWatcher = useCallback(async (): Promise<boolean> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGpsStatus('denied');
        return false;
      }
      if (locationSubRef.current) return true;
      setGpsStatus('searching');
      locationSubRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 1000,
          distanceInterval: 1,
        },
        (loc) => {
          const sample: GpsSample = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
            altitudeM: loc.coords.altitude ?? null,
            speedKmh:
              loc.coords.speed !== null && loc.coords.speed >= 0
                ? loc.coords.speed * 3.6
                : null,
            headingDeg:
              loc.coords.heading !== null && loc.coords.heading >= 0
                ? loc.coords.heading
                : null,
            accuracyM: loc.coords.accuracy ?? null,
            timestamp: loc.timestamp || Date.now(),
          };
          gpsRef.current = sample;
          setGpsSample(sample);
          setGpsStatus('locked');
        }
      );
      return true;
    } catch (err) {
      console.warn('[AppProvider] Location watch failed', err);
      return false;
    }
  }, []);

  // Bootstrap DB, settings, crash recovery, sample ride seeder, and OBD listeners
  useEffect(() => {
    let mounted = true;
    liveFusionRef.current.start('live-preview', Date.now());

    (async () => {
      try {
        const loadedSettings = await settingsRepository.getSettings();
        if (mounted) {
          settingsRef.current = loadedSettings;
          setSettings(loadedSettings);
          liveFusionRef.current = new SensorFusionEngine(
            loadedSettings.bikeProfile, 'live-preview', loadedSettings.calibration
          );
          liveFusionRef.current.start('live-preview', Date.now());
        }
        await rideRepository.recoverUnfinishedRides();
        await seedSampleRideIfEmpty(rideRepository);
        if (mounted) {
          await refreshRides();
        }
      } catch (err) {
        console.warn('[AppProvider] Bootstrap warning', err);
      } finally {
        if (mounted) setReady(true);
      }
    })();

    const unsubState = obdManager.onStateChange((state) => {
      setObdState(state);
      setObdDevice(obdManager.getDevice());
    });
    const unsubSnap = obdManager.onSnapshot((snap) => {
      rawObdRef.current = snap;
      liveFusionRef.current.updateObd(snap);
      recorderRef.current.updateObd(snap);
      setRawObdSnapshot(snap);
    });
    const unsubEcu = obdManager.onEcuInfo((info) => setEcuInfo(info));
    const unsubLogs = obdManager.onLogs((logs) => setObdLogs(logs));

    // IMU sensor subscriptions (10 Hz)
    Accelerometer.setUpdateInterval(100);
    Gyroscope.setUpdateInterval(100);
    const accelSub = Accelerometer.addListener((data) => {
      imuRef.current = {
        ...imuRef.current,
        accelX: data.x * 9.80665,
        accelY: data.y * 9.80665,
        accelZ: data.z * 9.80665,
        timestamp: Date.now(),
      };
    });
    const gyroSub = Gyroscope.addListener((data) => {
      imuRef.current = {
        ...imuRef.current,
        gyroX: data.x,
        gyroY: data.y,
        gyroZ: data.z,
        timestamp: Date.now(),
      };
    });

    // Try starting GPS passively if already granted
    Location.getForegroundPermissionsAsync()
      .then((perm) => {
        if (mounted && perm.status === 'granted') {
          void startLocationWatcher();
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unsubState();
      unsubSnap();
      unsubEcu();
      unsubLogs();
      accelSub.remove();
      gyroSub.remove();
      locationSubRef.current?.remove();
      locationSubRef.current = null;
    };
  }, [refreshRides, startLocationWatcher]);

  // Keep screen awake during active recording if enabled
  useEffect(() => {
    if (recorderState === 'recording' && settings.keepScreenAwake) {
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    } else {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    }
  }, [recorderState, settings.keepScreenAwake]);

  // 1 Hz live fusion + ride recording loop (driven by foreground service heartbeat when recording, with JS interval fallback)
  const runFusionTick = useCallback((now: number) => {
    if (now - lastTickAtRef.current < 650) return;
    lastTickAtRef.current = now;
    supervisor.retryIfDue(now);

    const simGps = obdManager.getSimulatedGps();
    const effectiveGps = simGps ?? gpsRef.current;
    if (simGps) {
      setGpsSample(simGps);
      setGpsStatus('simulated');
    }
    const snap = rawObdRef.current;
    const effectiveObd = snap.connected ? snap : null;
    const imu = imuRef.current;

    const hr = readHeartRate(now, effectiveObd, lastLeanRef.current);
    const live = liveFusionRef.current;
    live.updateHeartRate(hr?.bpm ?? null, hr?.timestamp);
    live.updateObd(effectiveObd);
    live.updateGps(effectiveGps);
    live.updateImu(imu);
    const preview = live.tick(now);
    lastLeanRef.current = preview.leanAngleDeg;
    let current = preview;
    const recorder = recorderRef.current;
    if (recorder.getState() === 'recording' || recorder.getPauseReason() === 'auto') {
      const sample = recorder.recordTick(effectiveObd, effectiveGps, imu, now, hr?.bpm ?? null, hr?.timestamp);
      syncRecorderState();
      if (sample) {
        current = sample;
        setActiveRideSamples(recorder.getSamples());
        setActiveRideStats(recorder.getLiveStats());
      }
    }
    setLiveSample(current);

    if (recorder.getState() === 'idle') return;
    const { watchMirrorEnabled, unitSystem } = settingsRef.current;
    const last = lastMirrorRef.current;
    const reason = recorder.getPauseReason();
    if (!watchMirrorEnabled) {
      if (last) void ObdBluetooth.updateRideNotification('', '', false, false).catch(() => {});
      lastMirrorRef.current = null;
    } else if (!last || reason !== last.pauseReason || now - last.timestamp >= 1900) {
      const { title, subtitle } = formatWatchNotification(current, recorder.getLiveStats(), reason, unitSystem);
      lastMirrorRef.current = { timestamp: now, pauseReason: reason };
      void ObdBluetooth.updateRideNotification(title, subtitle, reason !== null, true)
        .catch(err => console.warn('[AppProvider] Ride notification update failed', err));
    }
  }, [readHeartRate, supervisor, syncRecorderState]);

  useEffect(() => {
    const bgLocSub = ObdBluetooth.addListener('onBackgroundLocation', (sample) => {
      gpsRef.current = sample;
      setGpsSample(sample);
      setGpsStatus('locked');
    });
    const tickSub = ObdBluetooth.addListener('onRideTick', ({ timestamp }) => {
      runFusionTick(timestamp || Date.now());
    });
    const obdPollSub = ObdBluetooth.addListener('onObdPollTick', () => {
      obdManager.triggerPollCycle();
    });
    const interval = setInterval(() => {
      runFusionTick(Date.now());
    }, 1000);

    return () => {
      clearInterval(interval);
      bgLocSub.remove();
      tickSub.remove();
      obdPollSub.remove();
      void ObdBluetooth.stopRideService?.().catch(() => {});
    };
  }, [runFusionTick]);

  const refreshOverlayPermission = useCallback(async () => {
    if (!overlaySupported) return false;
    const granted = await ObdBluetooth.canDrawOverlays().catch(() => false);
    setOverlayPermissionGranted(granted);
    if (!granted) setOverlayVisible(false);
    return granted;
  }, []);

  const requestOverlayPermission = useCallback(async () => {
    if (overlaySupported && !(await refreshOverlayPermission())) {
      await ObdBluetooth.requestOverlayPermission();
    }
  }, [refreshOverlayPermission]);

  const toggleOverlay = useCallback(async () => {
    if (!overlaySupported) return false;
    if (overlayVisible) {
      await ObdBluetooth.hideOverlay();
      setOverlayVisible(false);
      return false;
    }
    if (!(await refreshOverlayPermission())) {
      await ObdBluetooth.requestOverlayPermission();
      return false;
    }
    const started = await ObdBluetooth.showOverlay().catch(() => false);
    setOverlayVisible(started);
    return started;
  }, [overlayVisible, refreshOverlayPermission]);

  useEffect(() => {
    if (!ready || !isAvailable) return;
    supervisor.configure(settingsRef.current);
    const retry = () => { void supervisor.attempt(); };
    const radio = ObdBluetooth.addListener('onBluetoothStateChanged', ({ enabled }) => {
      if (enabled) retry();
    });
    const online = ObdBluetooth.addListener('onBluetoothDeviceOnline', ({ address }) => {
      supervisor.deviceOnline(address);
    });
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') retry();
    });
    return () => {
      radio.remove();
      online.remove();
      foreground.remove();
      supervisor.clear();
    };
  }, [ready, supervisor, settings.autoReconnect, settings.lastDeviceId, settings.lastDeviceTransport,
    settings.lastDeviceName]);

  useEffect(() => {
    if (!overlaySupported) return;
    const refresh = async () => {
      if (await refreshOverlayPermission()) {
        setOverlayVisible(await ObdBluetooth.isOverlayVisible().catch(() => false));
      }
    };
    void refresh();
    const closed = ObdBluetooth.addListener('onOverlayClosed', () => setOverlayVisible(false));
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => {
      closed.remove();
      foreground.remove();
    };
  }, [refreshOverlayPermission]);

  useEffect(() => {
    if (!overlayVisible) return;
    const now = Date.now();
    const { bikeProfile, unitSystem } = settings;
    const speed = liveFusionRef.current.currentSpeedKmh(now);
    const fresh = obdSnapshot.connected && now - obdSnapshot.timestamp <= OBD_FRESH_MS;
    const rpmTime = obdSnapshot.rawReadings['010C']?.timestamp ?? obdSnapshot.timestamp;
    const rpm = fresh && now - rpmTime <= OBD_FRESH_MS ? obdSnapshot.rpm : null;
    const coolant = fresh ? obdSnapshot.coolantTempC : null;
    const accel = liveSample?.accelG ?? 0;
    void ObdBluetooth.updateOverlayData({
      speedText: String(Math.round(convertSpeed(speed, unitSystem))),
      speedUnit: speedUnitLabel(unitSystem),
      rpm: rpm,
      rpmText: rpm === null ? '—' : String(Math.round(rpm)),
      redlineRpm: bikeProfile.redlineRpm,
      shiftLightRpm: bikeProfile.shiftLightRpm,
      coolantText: coolant === null ? '—' : `${Math.round(convertTemp(coolant, unitSystem))}${tempUnitLabel(unitSystem)}`,
      accelText: `${accel >= 0 ? '+' : ''}${accel.toFixed(2)}G`,
      hrText: heartRateBpm !== null ? `${Math.round(heartRateBpm)}` : '',
      recording: recorderState === 'recording',
      autoPaused: pauseReason === 'auto',
      manualPaused: pauseReason === 'manual',
      durationText: pauseReason === 'auto' ? 'Waiting for bike' : pauseReason === 'manual' ? 'PAUSED' : formatDuration(activeRideStats.durationMs),
      highlightCount: activeRideStats.highlightCount ?? 0,
      connected: obdSnapshot.connected,
    }).catch(() => {});
  }, [overlayVisible, settings, obdSnapshot, liveSample, heartRateBpm, recorderState, pauseReason, activeRideStats.durationMs, activeRideStats.highlightCount]);

  const connectDevice = useCallback(
    (device: BluetoothDeviceInfo) => supervisor.manualConnect(async () => {
      if (device.transport !== 'simulator') await requestBluetoothPermissions();
      await obdManager.connect(device);
      if (obdManager.getDevice()?.id !== device.id) return;
      await updateSettings({
        lastDeviceId: device.id,
        lastDeviceName: device.name,
        lastDeviceTransport: device.transport,
      });
    }),
    [supervisor, requestBluetoothPermissions, updateSettings]
  );

  const connectSimulator = useCallback(() => connectDevice({
    id: 'simulator',
    name: 'Virtual Triumph Scrambler 400X',
    address: 'simulator',
    transport: 'simulator',
  }), [connectDevice]);

  const disconnectObd = useCallback(async () => {
    supervisor.disconnect();
    await obdManager.disconnect();
    if (!gpsRef.current) {
      setGpsStatus('idle');
    } else {
      setGpsStatus('locked');
    }
  }, [supervisor]);

  const startRide = useCallback(
    async (title?: string): Promise<string> => {
      const isDemo = obdManager.getDevice()?.transport === 'simulator';
      if (!isDemo) {
        await startLocationWatcher();
      }
      if (settingsRef.current.watchMirrorEnabled && Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
      }
      lastMirrorRef.current = null;
      const id = await recorderRef.current.startRide({
        title,
        bikeProfile: settingsRef.current.bikeProfile,
        riderWeightKg: settingsRef.current.riderWeightKg,
        calibration: settingsRef.current.calibration,
        autoPauseEnabled: settingsRef.current.autoPauseEnabled,
        autoPauseSpeedKmh: settingsRef.current.autoPauseSpeedKmh,
        autoPauseDelaySec: settingsRef.current.autoPauseDelaySec,
        isDemo,
      });
      await ObdBluetooth.startRideService?.(
        title?.trim() || 'Dicey Wheels — Recording Ride',
        isDemo
          ? 'Recording simulated Triumph Scrambler 400X telemetry'
          : 'Capturing GPS & OBD-II bike telemetry'
      ).catch((err) => {
        console.warn('[AppProvider] Could not start ride foreground service', err);
      });
      syncRecorderState();
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      return id;
    },
    [startLocationWatcher, syncRecorderState]
  );

  const pauseRide = useCallback(() => {
    void recorderRef.current.pauseRide();
    syncRecorderState();
  }, [syncRecorderState]);

  const resumeRide = useCallback(() => {
    recorderRef.current.resumeRide();
    syncRecorderState();
  }, [syncRecorderState]);

  const stopRide = useCallback(
    async (titleOverride?: string): Promise<RideDetail | null> => {
      const detail = await recorderRef.current.stopRide(titleOverride).finally(syncRecorderState);
      await ObdBluetooth.stopRideService?.().catch(() => {});
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      await refreshRides();
      return detail;
    },
    [refreshRides, syncRecorderState]
  );

  const discardActiveRide = useCallback(async () => {
    const rideId = recorderRef.current.getCurrentRideId();
    await recorderRef.current.stopRide().finally(syncRecorderState);
    await ObdBluetooth.stopRideService?.().catch(() => {});
    setActiveRideSamples([]);
    setActiveRideStats(createEmptyRideStats());
    if (rideId) {
      await rideRepository.deleteRide(rideId);
    }
    await refreshRides();
  }, [refreshRides, syncRecorderState]);

  const deleteRide = useCallback(
    async (id: string) => {
      await rideRepository.deleteRide(id);
      await refreshRides();
    },
    [refreshRides]
  );

  const updateRideMeta = useCallback(
    async (id: string, patch: { title?: string; notes?: string }) => {
      await rideRepository.updateRideMeta(id, patch);
      await refreshRides();
    },
    [refreshRides]
  );

  const sendRawObdCommand = useCallback(
    (cmd: string) => obdManager.sendRawCommand(cmd),
    []
  );
  const readDtcs = useCallback(() => obdManager.readDtcs(), []);
  const clearDtcs = useCallback(() => obdManager.clearDtcs(), []);

  const markRideHighlight = useCallback(() => recorderRef.current.markHighlight(), []);

  useEffect(() => {
    const sub = ObdBluetooth.addListener('onWatchRideAction', ({ action }) => {
      const state = recorderRef.current.getState();
      if (state === 'idle' || !settingsRef.current.watchMirrorEnabled) return;
      switch (action) {
        case 'pause_resume':
          if (state === 'recording') pauseRide();
          else resumeRide();
          break;
        case 'highlight':
          markRideHighlight();
          break;
        case 'stop':
          void stopRide().catch(err => console.warn('[AppProvider] Watch save failed', err));
          break;
      }
    });
    return () => sub.remove();
  }, [pauseRide, resumeRide, markRideHighlight, stopRide]);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      settings,
      updateSettings,
      obdState,
      obdDevice,
      rawObdSnapshot,
      obdSnapshot,
      autoConnectActive,
      autoConnectStatus,
      overlaySupported,
      overlayPermissionGranted,
      overlayVisible,
      toggleOverlay,
      requestOverlayPermission,
      refreshOverlayPermission,
      ecuInfo,
      obdLogs,
      connectDevice,
      connectSimulator,
      disconnectObd,
      requestBluetoothPermissions,
      sendRawObdCommand,
      readDtcs,
      clearDtcs,
      gpsSample,
      gpsStatus,
      liveSample,
      requestLocationPermission: startLocationWatcher,
      recorderState,
      pauseReason,
      activeRideSamples,
      activeRideStats,
      startRide,
      pauseRide,
      resumeRide,
      stayPaused: pauseRide,
      stopRide,
      discardActiveRide,
      watchState,
      watchDevice,
      heartRateBpm,
      hrvRrMs: null,
      hasRrData: false,
      watchBatteryPct,
      heartRateZone,
      discoveredWatches,
      scanWatches,
      stopWatchScan,
      connectWatch,
      disconnectWatch,
      markRideHighlight,
      rideHighlightsCount: activeRideStats.highlightCount ?? 0,
      rides,
      ridesLoading,
      refreshRides,
      deleteRide,
      updateRideMeta,
    }),
    [
      ready,
      settings,
      updateSettings,
      obdState,
      obdDevice,
      rawObdSnapshot,
      obdSnapshot,
      autoConnectActive,
      autoConnectStatus,
      overlaySupported,
      overlayPermissionGranted,
      overlayVisible,
      toggleOverlay,
      requestOverlayPermission,
      refreshOverlayPermission,
      ecuInfo,
      obdLogs,
      connectDevice,
      connectSimulator,
      disconnectObd,
      requestBluetoothPermissions,
      sendRawObdCommand,
      readDtcs,
      clearDtcs,
      gpsSample,
      gpsStatus,
      liveSample,
      startLocationWatcher,
      recorderState,
      pauseReason,
      activeRideSamples,
      activeRideStats,
      startRide,
      pauseRide,
      resumeRide,
      stopRide,
      discardActiveRide,
      watchState,
      watchDevice,
      heartRateBpm,
      watchBatteryPct,
      heartRateZone,
      discoveredWatches,
      scanWatches,
      stopWatchScan,
      connectWatch,
      disconnectWatch,
      markRideHighlight,
      rides,
      ridesLoading,
      refreshRides,
      deleteRide,
      updateRideMeta,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useAppState(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppProvider');
  }
  return ctx;
}
