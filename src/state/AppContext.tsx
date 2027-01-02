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
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  AppSettings,
  BluetoothDeviceInfo,
  DtcCode,
  EcuInfo,
  GpsSample,
  HeartRateZone,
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
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { useWatch } from './useWatch';
import { formatWatchNotification } from '@/telemetry/watchMetrics';
import { AutoConnectSupervisor } from './autoConnect';
import { obdManager } from '@/obd';
import ObdBluetooth, { isAvailable, type RideNotificationState } from '@modules/obd-bluetooth';
import {
  createEmptyRideStats,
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

  // Smartwatch & BLE Heart Rate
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
  const liveFusionRef = useRef<SensorFusionEngine>(
    new SensorFusionEngine(DEFAULT_APP_SETTINGS.bikeProfile)
  );
  const recorderRef = useRef<RideRecorder>(new RideRecorder(rideRepository));
  const locationSubRef = useRef<Location.LocationSubscription | null>(null);
  const lastTickAtRef = useRef<number>(0);
  const pendingOverlay = useRef(false);
  const savingRef = useRef(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const lastMirrorRef = useRef<{ timestamp: number; state: RideNotificationState; enabled: boolean } | null>(null);

  const syncRecorderState = useCallback(() => {
    const recorder = recorderRef.current;
    setRecorderState(recorder.getState());
    setPauseReason(recorder.getPauseReason());
    if (recorder.getState() === 'paused') {
      setActiveRideStats(recorder.getLiveStats());
      setActiveRideSamples(recorder.getSamples());
    }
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
    if (patch.autoPauseEnabled !== undefined) {
      recorderRef.current.setAutoPauseConfig({ enabled: next.autoPauseEnabled });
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
    readHeartRate, clearWatchBeats, hrvRrMs, hasRrData, watchState, watchDevice, heartRateBpm, watchBatteryPct, heartRateZone,
    discoveredWatches, scanWatches, stopWatchScan, connectWatch, disconnectWatch,
  } = useWatch(
    ready, obdState === 'connected' && obdDevice?.transport === 'simulator',
    settings, updateSettings, requestBluetoothPermissions
  );

  // A watch running Dicey Watch has its own ride controls, so a mirrored notification would buzz twice.
  const watchMirror = settings.watchMirrorEnabled && !watchDevice?.companionReady;
  const watchMirrorRef = useRef(watchMirror);
  watchMirrorRef.current = watchMirror;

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
      const recorder = recorderRef.current;
      const before = recorder.getState();
      recorder.updateObd(snap);
      if (before !== recorder.getState()) {
        clearWatchBeats();
        syncRecorderState();
      }
      setRawObdSnapshot(snap);
    });
    const unsubEcu = obdManager.onEcuInfo((info) => setEcuInfo(info));
    const unsubLogs = obdManager.onLogs((logs) => setObdLogs(logs));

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
      locationSubRef.current?.remove();
      locationSubRef.current = null;
    };
  }, [refreshRides, startLocationWatcher, clearWatchBeats, syncRecorderState]);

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

    const hr = readHeartRate(now, effectiveObd);
    const live = liveFusionRef.current;
    live.updateObd(effectiveObd);
    live.updateGps(effectiveGps);
    let current = live.tick(now, hr);
    const recorder = recorderRef.current;
    if (recorder.getState() === 'recording') {
      const sample = recorder.recordTick(effectiveObd, effectiveGps, null, now, hr);
      syncRecorderState();
      if (sample) {
        current = sample;
        setActiveRideSamples(recorder.getSamples());
        setActiveRideStats(recorder.getLiveStats());
      }
    }
    setLiveSample(current);
  }, [readHeartRate, supervisor, syncRecorderState]);

  useEffect(() => {
    if (recorderState === 'idle' || savingRef.current || !liveSample) return;
    const now = Date.now();
    const enabled = watchMirror;
    const { unitSystem } = settings;
    const state = saveFailed ? 'failed' : pauseReason ?? 'recording';
    const last = lastMirrorRef.current;
    if (last?.state === state && last.enabled === enabled && now - last.timestamp < 1900) return;
    const { title, subtitle } = formatWatchNotification(liveSample, activeRideStats, pauseReason, unitSystem);
    lastMirrorRef.current = { timestamp: now, state, enabled };
    const badge = rawObdRef.current.transport === 'simulator' ? 'DEMO · ' : '';
    void ObdBluetooth.updateRideNotification(saveFailed ? 'Save failed' : badge + title, subtitle, state, enabled)
      .catch(err => console.warn('[AppProvider] Ride notification update failed', err));
  }, [liveSample, activeRideStats, pauseReason, recorderState, settings, saveFailed, watchMirror]);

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
      pendingOverlay.current = true;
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
      const granted = await refreshOverlayPermission();
      const activate = pendingOverlay.current;
      pendingOverlay.current = false;
      if (granted) {
        const visible = activate ? ObdBluetooth.showOverlay() : ObdBluetooth.isOverlayVisible();
        setOverlayVisible(await visible.catch(() => false));
      }
    };
    void refresh();
    const closed = ObdBluetooth.addListener('onOverlayClosed', () => {
      autoHudShown.current = false;
      setOverlayVisible(false);
    });
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => {
      closed.remove();
      foreground.remove();
    };
  }, [refreshOverlayPermission]);

  // Auto HUD: leaving the app mid-ride floats the HUD, coming back or ending the ride puts it away.
  const autoHudShown = useRef(false);
  useEffect(() => {
    if (!overlaySupported) return;
    if (recorderState === 'idle') {
      if (autoHudShown.current) {
        autoHudShown.current = false;
        void ObdBluetooth.hideOverlay().catch(() => {});
        setOverlayVisible(false);
      }
      return;
    }
    if (!settings.autoHudEnabled) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background' && overlayPermissionGranted && !overlayVisible) {
        autoHudShown.current = true;
        void ObdBluetooth.showOverlay().catch(() => false).then(shown => {
          if (!shown) autoHudShown.current = false;
          setOverlayVisible(shown);
        });
      } else if (state === 'active' && autoHudShown.current) {
        autoHudShown.current = false;
        void ObdBluetooth.hideOverlay().catch(() => {});
        setOverlayVisible(false);
      }
    });
    return () => subscription.remove();
  }, [settings.autoHudEnabled, recorderState, overlayPermissionGranted, overlayVisible]);

  useEffect(() => {
    if (!overlayVisible) return;
    const now = Date.now();
    const { bikeProfile, unitSystem } = settings;
    const speed = liveFusionRef.current.currentMeasuredSpeedKmh(now);
    const fresh = obdSnapshot.connected && now - obdSnapshot.timestamp <= OBD_FRESH_MS;
    const rpmTime = obdSnapshot.rawReadings['010C']?.timestamp ?? obdSnapshot.timestamp;
    const rpm = fresh && now - rpmTime <= OBD_FRESH_MS ? obdSnapshot.rpm : null;
    const coolantAt = obdSnapshot.rawReadings['0105']?.timestamp ?? obdSnapshot.timestamp;
    const coolant = fresh && now - coolantAt <= 45_000 ? obdSnapshot.coolantTempC : null;
    const accel = liveSample?.accelG ?? 0;
    void ObdBluetooth.updateOverlayData({
      speedText: speed === null ? '—' : String(Math.round(convertSpeed(speed, unitSystem))),
      speedUnit: speedUnitLabel(unitSystem),
      rpm: rpm,
      rpmText: rpm === null ? '—' : String(Math.round(rpm)),
      redlineRpm: bikeProfile.redlineRpm,
      shiftLightRpm: settings.shiftLightEnabled ? bikeProfile.shiftLightRpm : 0,
      coolantText: coolant === null ? '—' : `${Math.round(convertTemp(coolant, unitSystem))}${tempUnitLabel(unitSystem)}`,
      accelText: speed === null || liveSample?.obdSpeedKmh == null ? '—' : `${accel >= 0 ? '+' : ''}${accel.toFixed(2)}G`,
      hrText: heartRateBpm !== null ? `${Math.round(heartRateBpm)}` : '',
      recording: recorderState === 'recording',
      autoPaused: pauseReason === 'auto',
      manualPaused: pauseReason === 'manual',
      durationText: (obdSnapshot.transport === 'simulator' ? 'DEMO · ' : '') +
        (pauseReason === 'manual' ? 'Paused · ' : '') + formatDuration(activeRideStats.durationMs),
      highlightCount: activeRideStats.highlightCount ?? 0,
      connected: obdSnapshot.connected,
    }).catch(() => {});
  }, [overlayVisible, settings, obdSnapshot, liveSample, heartRateBpm, recorderState, pauseReason, activeRideStats.durationMs, activeRideStats.highlightCount]);

  const connectDevice = useCallback(
    (device: BluetoothDeviceInfo) => supervisor.manualConnect(async () => {
      if (recorderRef.current.getState() !== 'idle' &&
          (device.transport === 'simulator' || obdManager.getDevice()?.transport === 'simulator')) {
        throw new Error('Finish the ride before switching simulator mode.');
      }
      if (device.transport !== 'simulator') await requestBluetoothPermissions();
      await obdManager.connect(device);
      if (obdManager.getDevice()?.id !== device.id) return;
      // Demo sessions must not replace the remembered physical adapter.
      if (device.transport === 'simulator') return;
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
    name: 'Virtual Bike Simulator',
    address: 'simulator',
    transport: 'simulator',
  }), [connectDevice]);

  const disconnectObd = useCallback(async () => {
    if (recorderRef.current.getState() !== 'idle' && obdManager.getDevice()?.transport === 'simulator') {
      throw new Error('Finish the demo ride before disconnecting the simulator.');
    }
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
      // A dialog cannot be answered from the watch, so only ask while the phone app is open.
      if (AppState.currentState === 'active' && settingsRef.current.watchMirrorEnabled && Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => {});
      }
      if (!isDemo) void startLocationWatcher();
      lastMirrorRef.current = null;
      const id = await recorderRef.current.startRide({
        title,
        bikeProfile: settingsRef.current.bikeProfile,
        obdConnected: rawObdRef.current.connected,
        calibration: settingsRef.current.calibration,
        autoPauseEnabled: settingsRef.current.autoPauseEnabled,
        isDemo,
      });
      clearWatchBeats();
      setSaveFailed(false);
      recorderRef.current.updateObd(rawObdRef.current, Date.now());
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      await ObdBluetooth.startRideService?.(
        title?.trim() || 'Dicey Wheels — Recording Ride',
        isDemo
          ? 'Recording simulated bike telemetry'
          : 'Capturing GPS & OBD-II bike telemetry'
      ).catch((err) => {
        console.warn('[AppProvider] Could not start ride foreground service', err);
      });
      syncRecorderState();
      return id;
    },
    [startLocationWatcher, clearWatchBeats, syncRecorderState]
  );

  /**
   * Android can refuse a foreground service while the phone app is in the background, and a ride
   * without one would stop recording in the rider's pocket. So secure the service first; if that
   * fails no ride starts and the watch asks for the phone app to be opened.
   */
  const startRideFromWatch = useCallback(async () => {
    await ObdBluetooth.startRideService?.('Dicey Wheels — Recording Ride', 'Started from your watch');
    try {
      await startRide();
    } catch (error) {
      if (recorderRef.current.getState() === 'idle') await ObdBluetooth.stopRideService?.().catch(() => {});
      throw error;
    }
  }, [startRide]);

  const pauseRide = useCallback(() => {
    void recorderRef.current.pauseRide();
    syncRecorderState();
  }, [syncRecorderState]);

  const stayPaused = useCallback(() => {
    recorderRef.current.stayPaused();
    syncRecorderState();
  }, [syncRecorderState]);

  const resumeRide = useCallback(() => {
    if (savingRef.current) return;
    clearWatchBeats();
    setSaveFailed(false);
    recorderRef.current.resumeRide();
    syncRecorderState();
  }, [clearWatchBeats, syncRecorderState]);

  const finishRide = useCallback(async (discard: boolean, titleOverride?: string) => {
    const recorder = recorderRef.current;
    if (savingRef.current || recorder.getState() === 'idle') return null;
    savingRef.current = true;
    const mirror = watchMirrorRef.current;
    try {
      const result = recorder.stopRide(titleOverride);
      syncRecorderState();
      void ObdBluetooth.updateRideNotification(discard ? 'Discarding…' : 'Saving…', '', 'saving', mirror)
        .catch(() => {});
      const detail = await result;
      if (!detail) return null;
      if (!discard && mirror) {
        await ObdBluetooth.updateRideNotification('Ride saved', detail.title, 'saved', true).catch(() => {});
      }
      pendingOverlay.current = false;
      await Promise.all([
        ObdBluetooth.stopRideService?.().catch(() => {}),
        ObdBluetooth.hideOverlay().catch(() => {}),
      ]);
      setOverlayVisible(false);
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      if (discard) await rideRepository.deleteRide(detail.id);
      await refreshRides();
      return detail;
    } catch (error) {
      lastMirrorRef.current = null;
      setSaveFailed(true);
      throw error;
    } finally {
      savingRef.current = false;
      syncRecorderState();
    }
  }, [refreshRides, syncRecorderState]);

  const stopRide = useCallback((title?: string) => finishRide(false, title), [finishRide]);
  const discardActiveRide = useCallback(async () => { await finishRide(true); }, [finishRide]);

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
  const lastWatchPushRef = useRef<{ at: number; state: string; device: WatchDeviceInfo | null }>({
    at: 0, state: '', device: null,
  });

  // Stream live bike telemetry to Dicey Watch, at most about twice a second.
  useEffect(() => {
    if (!watchDevice?.companionReady) return;
    const now = Date.now();
    const rideState: 'idle' | 'recording' | 'auto' | 'manual' =
      recorderState === 'idle'
        ? 'idle'
        : recorderState === 'recording'
        ? 'recording'
        : pauseReason === 'auto'
        ? 'auto'
        : 'manual';
    const prev = lastWatchPushRef.current;
    if (prev.state === rideState && prev.device === watchDevice && now - prev.at < 450) return;
    lastWatchPushRef.current = { at: now, state: rideState, device: watchDevice };

    const { bikeProfile, unitSystem } = settings;
    const speedKmh = liveFusionRef.current.currentMeasuredSpeedKmh(now);
    const fresh = obdSnapshot.connected && now - obdSnapshot.timestamp <= OBD_FRESH_MS;
    const rpmTime = obdSnapshot.rawReadings['010C']?.timestamp ?? obdSnapshot.timestamp;
    const rpm = fresh && now - rpmTime <= OBD_FRESH_MS ? obdSnapshot.rpm : null;
    const coolantAt = obdSnapshot.rawReadings['0105']?.timestamp ?? obdSnapshot.timestamp;
    const coolant = fresh && now - coolantAt <= 45_000 ? obdSnapshot.coolantTempC : null;
    const accelG = speedKmh !== null && liveSample?.obdSpeedKmh != null ? liveSample.accelG : null;

    void ObdBluetooth.updateWatchTelemetry({
      obdConnected: obdSnapshot.connected,
      imperial: unitSystem === 'imperial',
      rideState,
      speedDisplay: speedKmh !== null ? convertSpeed(speedKmh, unitSystem) : null,
      rpm,
      redlineRpm: bikeProfile.redlineRpm,
      shiftRpm: settings.shiftLightEnabled ? bikeProfile.shiftLightRpm : null,
      coolantDisplay: coolant !== null ? convertTemp(coolant, unitSystem) : null,
      accelG,
      durationSec: Math.floor(activeRideStats.durationMs / 1000),
    }).catch(() => {});
  }, [watchDevice, settings, obdSnapshot, liveSample, recorderState, pauseReason, activeRideStats.durationMs]);

  useEffect(() => {
    const star = ObdBluetooth.addListener('onOverlayHighlight', markRideHighlight);
    const sub = ObdBluetooth.addListener('onWatchRideAction', ({ action, state: expected }) => {
      const recorder = recorderRef.current;
      const state = recorder.getState();
      if (savingRef.current) return;
      const fromCompanion = expected === 'companion';
      if (fromCompanion) {
        if (action === 'start' && state === 'idle') {
          void startRideFromWatch().catch(err => console.warn('[AppProvider] Watch start failed', err));
          return;
        }
        if (state === 'idle') return;
      } else {
        if (state === 'idle' || !watchMirrorRef.current) return;
        if (expected !== (saveFailed ? 'failed' : recorder.getPauseReason() ?? 'recording')) return;
      }
      switch (action) {
        case 'pause_resume':
          if (state === 'recording') pauseRide();
          else if (recorder.getPauseReason() === 'manual') resumeRide();
          break;
        case 'stay_paused':
          stayPaused();
          break;
        case 'highlight':
          markRideHighlight();
          break;
        case 'stop':
          void stopRide().catch(err => console.warn('[AppProvider] Watch save failed', err));
          break;
      }
    });
    return () => { sub.remove(); star.remove(); };
  }, [startRideFromWatch, pauseRide, resumeRide, stayPaused, markRideHighlight, stopRide, saveFailed]);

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
      stayPaused,
      stopRide,
      discardActiveRide,
      watchState,
      watchDevice,
      heartRateBpm,
      hrvRrMs,
      hasRrData,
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
      stayPaused,
      stopRide,
      discardActiveRide,
      watchState,
      watchDevice,
      heartRateBpm,
      hrvRrMs,
      hasRrData,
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
