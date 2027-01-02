import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import ObdBluetooth, { isAvailable } from '@modules/obd-bluetooth';
import { computeHeartRateZone } from '@/config/bikeProfile';
import { WatchWindow } from '@/telemetry/watchMetrics';
import { SimulatedWatch } from '@/obd/simulator';
import type { AppSettings, ObdSnapshot, WatchConnectionState, WatchDeviceInfo } from '@/types';

/** Fast retry so Galaxy Watch 7 one-tap Tile start connects well inside its 15s window. */
const RETRY_MS = 5_000;
/** After a drop, give the watch a moment to advertise again before the first attempt. */
const RETRY_AFTER_DROP_MS = 2_500;

const DEMO_WATCH: WatchDeviceInfo = {
  id: 'simulator-watch',
  address: 'simulator-watch',
  name: 'Virtual Watch (Demo)',
  batteryPct: 92,
  isSimulator: true,
};

export function useWatch(
  ready: boolean,
  simulator: boolean,
  settings: AppSettings,
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>,
  requestPermissions: (includeLocation: boolean) => Promise<boolean>
) {
  const [connection, setConnection] = useState<WatchConnectionState>('disconnected');
  const [watchDevice, setWatchDevice] = useState<WatchDeviceInfo | null>(null);
  const [heartRateBpm, setHeartRate] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [discoveredWatches, setDiscovered] = useState<WatchDeviceInfo[]>([]);
  const readings = useRef(new WatchWindow());
  const simulatedWatch = useRef(new SimulatedWatch());
  const [hrvRrMs, setHrvRrMs] = useState<number | null>(null);
  const [hasRrData, setHasRrData] = useState(false);
  const device = useRef<WatchDeviceInfo | null>(null);
  const scan = useRef<WatchDeviceInfo[] | null>(null);
  const generation = useRef(0);
  const suspended = useRef(false);
  const retryLink = useRef<(() => void) | null>(null);
  const retryAt = useRef(0);

  const select = useCallback((next: WatchDeviceInfo | null, state: WatchConnectionState) => {
    device.current = next;
    readings.current = new WatchWindow();
    simulatedWatch.current = new SimulatedWatch();
    setHasRrData(false);
    setHrvRrMs(null);
    setHeartRate(null);
    setWatchDevice(next);
    setConnection(state);
  }, []);

  useEffect(() => {
    const found = ObdBluetooth.addListener('onWatchFound', watch => {
      const results = scan.current;
      if (!results) return;
      // A watch is reported again once its scan response identifies it as Dicey Watch.
      const known = results.findIndex(item => item.id === watch.id);
      if (known >= 0) results[known] = watch;
      else results.push(watch);
      setDiscovered([...results]);
    });
    const state = ObdBluetooth.addListener('onWatchState', event => {
      if (!device.current || device.current.isSimulator) return;
      // Explicit disconnects are already handled locally, possibly before a new selection.
      if (event.companion) {
        device.current = { ...device.current, companion: true, companionReady: true };
        setWatchDevice(device.current);
        return;
      }
      if (event.state === 'connected' && device.current.companionReady) {
        // The link is being set up again after the watch app restarted.
        device.current = { ...device.current, companionReady: false };
        setWatchDevice(device.current);
        return;
      }
      if (event.state === 'error' || (event.state === 'disconnected' && event.message)) {
        select(null, event.state);
        retryAt.current = Date.now() + RETRY_AFTER_DROP_MS;
      }
    });
    const hr = ObdBluetooth.addListener('onWatchHeartRate', packet => {
      if (!device.current || device.current.isSimulator) return;
      readings.current.push(packet);
    });
    const battery = ObdBluetooth.addListener('onWatchBattery', ({ pct }) => {
      if (!device.current || device.current.isSimulator) return;
      device.current = { ...device.current, batteryPct: pct };
      setWatchDevice(device.current);
    });
    return () => {
      generation.current++;
      device.current = null;
      scan.current = null;
      found.remove();
      state.remove();
      hr.remove();
      battery.remove();
      void ObdBluetooth.disconnectWatch().catch(() => {});
    };
  }, [select]);

  const stopWatchScan = useCallback(async () => {
    if (!scan.current) return;
    scan.current = null;
    setScanning(false);
    await ObdBluetooth.stopWatchScan();
  }, []);

  const scanWatches = useCallback(async () => {
    if (scan.current) return [...scan.current];
    const results = simulator ? [DEMO_WATCH] : [];
    scan.current = results;
    setDiscovered([...results]);
    setScanning(true);
    try {
      // Demo remains usable offline, without a permission prompt.
      const permitted = simulator
        ? (await ObdBluetooth.getPermissionStatus()).bluetoothScan
        : await requestPermissions(false);
      if (scan.current !== results) return [...results];
      if (!permitted && !simulator) throw new Error('Bluetooth permission required.');
      if (permitted && isAvailable) {
        await ObdBluetooth.startWatchScan(10_000);
      }
      return [...results];
    } catch (error) {
      if (simulator || scan.current !== results) return [...results];
      if (!device.current) setConnection('error');
      throw error;
    } finally {
      if (scan.current === results) {
        scan.current = null;
        setScanning(false);
      }
    }
  }, [simulator, requestPermissions]);

  const disconnectWatch = useCallback(async () => {
    suspended.current = true;
    generation.current++;
    select(null, 'disconnected');
    await stopWatchScan();
    await ObdBluetooth.disconnectWatch();
  }, [select, stopWatchScan]);

  const connectWatch = useCallback(async (watch: WatchDeviceInfo, automatic = false) => {
    if (watch.isSimulator && !simulator) throw new Error('Start the OBD simulator first.');
    const attempt = ++generation.current;
    // Keep foreground/radio retries out of a manual permission dialog.
    suspended.current = true;
    const previous = device.current;
    select(null, 'connecting');
    try {
      await stopWatchScan();
      if (attempt !== generation.current) return;
      if (previous && !previous.isSimulator) await ObdBluetooth.disconnectWatch();
      if (attempt !== generation.current) return;
      if (watch.isSimulator) {
        select(DEMO_WATCH, 'connected');
        return;
      }
      if (!automatic && !(await requestPermissions(false))) throw new Error('Bluetooth permission required.');
      if (attempt !== generation.current) return;
      select(watch, 'connecting');
      await ObdBluetooth.connectWatch(watch.address);
      if (attempt !== generation.current || !device.current) return;
      setConnection('connected');
    } catch (error) {
      if (attempt !== generation.current) return;
      select(null, 'error');
      throw error;
    } finally {
      if (attempt === generation.current) suspended.current = false;
    }
    if (!automatic) await updateSettings({ lastWatchId: watch.address, lastWatchName: watch.name });
  }, [requestPermissions, select, simulator, stopWatchScan, updateSettings]);

  const { autoConnectWatch, lastWatchId, lastWatchName } = settings;
  useEffect(() => {
    if (!ready) return;
    if (simulator) {
      if (!device.current && !suspended.current) select(DEMO_WATCH, 'connected');
    } else {
      if (device.current?.isSimulator) select(null, 'disconnected');
      setDiscovered(list => list.some(item => item.isSimulator) ? list.filter(item => !item.isSimulator) : list);
    }
  }, [ready, simulator, connection, select]);

  useEffect(() => {
    if (!ready || simulator || !isAvailable || !autoConnectWatch || !lastWatchId) return;
    // Only inspect permissions on automatic attempts. The OBD supervisor owns its own link.
    let cancelled = false;
    let busy = false;
    const retry = async () => {
      if (busy || suspended.current || device.current || scan.current) return;
      busy = true;
      retryAt.current = Date.now() + RETRY_MS;
      const attempt = generation.current;
      try {
        const status = await ObdBluetooth.getPermissionStatus();
        if (cancelled || attempt !== generation.current || device.current || scan.current ||
            !status.bluetoothEnabled || !status.bluetoothConnect) return;
        const address = lastWatchId.replace(/^(watch|ble):/i, '');
        await connectWatch({ id: lastWatchId, address, name: lastWatchName || address }, true);
      } catch {
        // The watch may be out of range or broadcasting may be disabled.
      } finally {
        busy = false;
      }
    };
    void retry();
    retryLink.current = () => void retry();
    const timer = setInterval(() => {
      if (Date.now() >= retryAt.current) void retry();
    }, RETRY_MS);
    const radio = ObdBluetooth.addListener('onBluetoothStateChanged', ({ enabled }) => {
      if (enabled) void retry();
    });
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void retry();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      retryLink.current = null;
      radio.remove();
      foreground.remove();
    };
  }, [ready, simulator, autoConnectWatch, lastWatchId, lastWatchName, connectWatch]);

  // Sample on the existing ride heartbeat, including when background JS timers are throttled.
  const clearWatchBeats = useCallback(() => {
    readings.current.clearBeats();
    simulatedWatch.current = new SimulatedWatch();
  }, []);

  const readHeartRate = useCallback((now: number, obd: ObdSnapshot | null) => {
    // The heartbeat also drives reconnects, as JS timers stall with the phone locked in a pocket.
    if (now >= retryAt.current) retryLink.current?.();
    if (device.current?.isSimulator && obd?.transport === 'simulator') {
      readings.current.push(simulatedWatch.current.read(now, obd.speedKmh ?? 0, obd.rpm, obd.throttlePct));
    }
    const fresh = readings.current.read(now);
    setHeartRate(fresh?.bpm ?? null);
    setHrvRrMs(fresh?.rrIntervalsMs.at(-1) ?? null);
    setHasRrData(readings.current.hasRrData);
    return fresh;
  }, []);

  return {
    readHeartRate,
    clearWatchBeats,
    hrvRrMs,
    hasRrData,
    watchState: scanning ? 'scanning' as const : connection,
    watchDevice,
    heartRateBpm,
    watchBatteryPct: watchDevice?.batteryPct ?? null,
    heartRateZone: computeHeartRateZone(heartRateBpm, settings.riderMaxHrBpm),
    discoveredWatches,
    scanWatches,
    stopWatchScan,
    connectWatch,
    disconnectWatch,
  };
}
