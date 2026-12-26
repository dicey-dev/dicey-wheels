import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, PermissionsAndroid } from 'react-native';
import * as Location from 'expo-location';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  AppSettings,
  BluetoothDeviceInfo,
  DtcCode,
  EcuInfo,
  GpsSample,
  ImuSample,
  ObdConnectionState,
  ObdLogEntry,
  ObdSnapshot,
  RideDetail,
  RideStats,
  RideSummary,
  TelemetrySample,
} from '@/types';
import { DEFAULT_APP_SETTINGS } from '@/config/bikeProfile';
import { obdManager } from '@/obd';
import ObdBluetooth from '@modules/obd-bluetooth';
import {
  createEmptyRideStats,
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
  obdSnapshot: ObdSnapshot;
  ecuInfo: EcuInfo | null;
  obdLogs: ObdLogEntry[];
  connectDevice: (device: BluetoothDeviceInfo) => Promise<void>;
  connectSimulator: () => Promise<void>;
  disconnectObd: () => Promise<void>;
  requestBluetoothPermissions: () => Promise<boolean>;
  sendRawObdCommand: (cmd: string) => Promise<string>;
  readDtcs: () => Promise<DtcCode[]>;
  clearDtcs: () => Promise<boolean>;

  // Live fused telemetry & phone sensors
  gpsSample: GpsSample | null;
  gpsStatus: GpsLockStatus;
  liveSample: TelemetrySample | null;
  requestLocationPermission: () => Promise<boolean>;

  // Ride recording
  recorderState: RideRecorderState;
  activeRideSamples: TelemetrySample[];
  activeRideStats: RideStats;
  startRide: (title?: string) => Promise<string>;
  pauseRide: () => void;
  resumeRide: () => void;
  stopRide: (titleOverride?: string) => Promise<RideDetail | null>;
  discardActiveRide: () => Promise<void>;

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
  const [obdSnapshot, setObdSnapshot] = useState<ObdSnapshot>(
    obdManager.getSnapshot()
  );
  const [ecuInfo, setEcuInfo] = useState<EcuInfo | null>(obdManager.getEcuInfo());
  const [obdLogs, setObdLogs] = useState<ObdLogEntry[]>(obdManager.getLogs());

  const [gpsSample, setGpsSample] = useState<GpsSample | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsLockStatus>('idle');
  const [liveSample, setLiveSample] = useState<TelemetrySample | null>(null);

  const [recorderState, setRecorderState] = useState<RideRecorderState>('idle');
  const [activeRideSamples, setActiveRideSamples] = useState<TelemetrySample[]>([]);
  const [activeRideStats, setActiveRideStats] = useState<RideStats>(
    createEmptyRideStats()
  );

  const [rides, setRides] = useState<RideSummary[]>([]);
  const [ridesLoading, setRidesLoading] = useState(true);

  // Refs for high-frequency tick loop without re-subscribing
  const obdSnapshotRef = useRef<ObdSnapshot>(obdSnapshot);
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
      liveFusionRef.current = new SensorFusionEngine(next.bikeProfile);
      liveFusionRef.current.start('live-preview', Date.now());
    }
    await settingsRepository.saveSettings(next);
  }, []);

  const requestBluetoothPermissions = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    try {
      const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : 31;
      const perms =
        apiLevel >= 31
          ? [
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
              PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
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
          liveFusionRef.current = new SensorFusionEngine(loadedSettings.bikeProfile);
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
      obdSnapshotRef.current = snap;
      setObdSnapshot(snap);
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

    const simGps = obdManager.getSimulatedGps();
    const effectiveGps = simGps ?? gpsRef.current;
    if (simGps) {
      setGpsSample(simGps);
      setGpsStatus('simulated');
    }
    const snap = obdSnapshotRef.current;
    const effectiveObd = snap.connected ? snap : null;
    const imu = imuRef.current;

    const recorder = recorderRef.current;
    if (recorder.getState() === 'recording') {
      const sample = recorder.recordTick(effectiveObd, effectiveGps, imu, now);
      if (sample) {
        setLiveSample(sample);
        setActiveRideSamples([...recorder.getSamples()]);
        setActiveRideStats(recorder.getLiveStats());
      }
    } else {
      liveFusionRef.current.updateObd(effectiveObd);
      liveFusionRef.current.updateGps(effectiveGps);
      liveFusionRef.current.updateImu(imu);
      const preview = liveFusionRef.current.tick(now);
      setLiveSample(preview);
    }
  }, []);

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

  const connectDevice = useCallback(
    async (device: BluetoothDeviceInfo) => {
      if (device.transport !== 'simulator') {
        await requestBluetoothPermissions();
      }
      await obdManager.connect(device);
      await updateSettings({
        lastDeviceId: device.id,
        lastDeviceName: device.name,
        lastDeviceTransport: device.transport,
      });
    },
    [requestBluetoothPermissions, updateSettings]
  );

  const connectSimulator = useCallback(async () => {
    await obdManager.connectSimulator();
    await updateSettings({
      lastDeviceId: 'simulator',
      lastDeviceName: 'Virtual Triumph Scrambler 400X',
      lastDeviceTransport: 'simulator',
    });
  }, [updateSettings]);

  const disconnectObd = useCallback(async () => {
    await obdManager.disconnect();
    if (!gpsRef.current) {
      setGpsStatus('idle');
    } else {
      setGpsStatus('locked');
    }
  }, []);

  const startRide = useCallback(
    async (title?: string): Promise<string> => {
      const isDemo = obdManager.getDevice()?.transport === 'simulator';
      if (!isDemo) {
        await startLocationWatcher();
      }
      const id = await recorderRef.current.startRide({
        title,
        bikeProfile: settingsRef.current.bikeProfile,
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
      setRecorderState('recording');
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      return id;
    },
    [startLocationWatcher]
  );

  const pauseRide = useCallback(() => {
    recorderRef.current.pauseRide();
    setRecorderState('paused');
  }, []);

  const resumeRide = useCallback(() => {
    recorderRef.current.resumeRide();
    setRecorderState('recording');
  }, []);

  const stopRide = useCallback(
    async (titleOverride?: string): Promise<RideDetail | null> => {
      const detail = await recorderRef.current.stopRide(titleOverride);
      await ObdBluetooth.stopRideService?.().catch(() => {});
      setRecorderState('idle');
      setActiveRideSamples([]);
      setActiveRideStats(createEmptyRideStats());
      await refreshRides();
      return detail;
    },
    [refreshRides]
  );

  const discardActiveRide = useCallback(async () => {
    const rideId = recorderRef.current.getCurrentRideId();
    await recorderRef.current.stopRide();
    await ObdBluetooth.stopRideService?.().catch(() => {});
    setRecorderState('idle');
    setActiveRideSamples([]);
    setActiveRideStats(createEmptyRideStats());
    if (rideId) {
      await rideRepository.deleteRide(rideId);
    }
    await refreshRides();
  }, [refreshRides]);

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

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      settings,
      updateSettings,
      obdState,
      obdDevice,
      obdSnapshot,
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
      activeRideSamples,
      activeRideStats,
      startRide,
      pauseRide,
      resumeRide,
      stopRide,
      discardActiveRide,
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
      obdSnapshot,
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
      activeRideSamples,
      activeRideStats,
      startRide,
      pauseRide,
      resumeRide,
      stopRide,
      discardActiveRide,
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
