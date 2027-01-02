import type { EventSubscription } from 'expo-modules-core';
import type {
  BluetoothDeviceInfo,
  GpsSample,
  ObdConnectionState,
  OverlayTelemetryPayload,
  PermissionStatusReport,
  WatchConnectionState,
  WatchDeviceInfo,
  WatchRideAction,
} from '@/types';

export type RideNotificationState = 'recording' | 'auto' | 'manual' | 'saving' | 'saved' | 'failed' | 'companion';

export interface WatchTelemetryPayload {
  obdConnected: boolean;
  imperial: boolean;
  rideState: 'idle' | 'recording' | 'auto' | 'manual';
  speedDisplay: number | null;
  rpm: number | null;
  redlineRpm: number;
  /** Null when the rider has turned the shift light off. */
  shiftRpm: number | null;
  coolantDisplay: number | null;
  accelG: number | null;
  durationSec: number;
}

export interface RenderedShareCard {
  path: string;
  uri: string;
}

export interface NativeShareResult {
  launched: boolean;
  target: 'chooser';
  fallback: boolean;
}

type Events = {
  onBluetoothStateChanged: { enabled: boolean };
  onBluetoothDeviceOnline: { address: string; name: string | null };
  onOverlayHighlight: Record<string, never>;
  onOverlayClosed: Record<string, never>;
  onDeviceFound: BluetoothDeviceInfo;
  onWatchFound: WatchDeviceInfo;
  /** `companion` arrives with a second "connected" once the Dicey Watch link is fully set up. */
  onWatchState: { state: WatchConnectionState; message?: string | null; companion?: boolean };
  onWatchHeartRate: { bpm: number; timestamp: number; rrIntervalsMs: number[]; latestRrMs: number | null };
  onWatchBattery: { pct: number };
  onWatchRideAction: { action: WatchRideAction; state: RideNotificationState };
  onConnectionState: { state: ObdConnectionState; message?: string };
  onLog: { message: string };
  onBackgroundLocation: GpsSample;
  onRideTick: { timestamp: number };
  onObdPollTick: { timestamp: number };
};

export interface ObdBluetoothModule {
  getPermissionStatus(): Promise<PermissionStatusReport>;
  getPairedDevices(): Promise<BluetoothDeviceInfo[]>;
  /** Resolves when discovery finishes or is stopped. Results arrive via onWatchFound. */
  startWatchScan(durationMs: number): Promise<void>;
  stopWatchScan(): Promise<void>;
  connectWatch(address: string): Promise<void>;
  disconnectWatch(): Promise<void>;
  /** `watchMirror` is ignored while the Dicey Watch app is connected, as it has its own ride controls. */
  updateRideNotification(title: string, subtitle: string, state: RideNotificationState, watchMirror: boolean): Promise<void>;
  updateWatchTelemetry(data: WatchTelemetryPayload): Promise<void>;
  startScan(durationMs: number): Promise<void>;
  stopScan(): Promise<void>;
  connect(address: string, transport: 'classic' | 'ble'): Promise<void>;
  disconnect(): Promise<void>;
  sendCommand(command: string, timeoutMs: number): Promise<string>;
  isConnected(): Promise<boolean>;
  canDrawOverlays(): Promise<boolean>;
  requestOverlayPermission(): Promise<void>;
  showOverlay(): Promise<boolean>;
  hideOverlay(): Promise<void>;
  isOverlayVisible(): Promise<boolean>;
  /** `alert` turns the HUD light orange. Losing the bike link mid-ride does so by itself. */
  updateOverlayData(data: OverlayTelemetryPayload & { alert?: boolean }): Promise<void>;
  startRideService?(title: string, subtitle: string): Promise<void>;
  stopRideService?(): Promise<void>;
  /**
   * Takes a ShareCardSpec as JSON. Optional map fields: `lat`/`lon` on every route point, `mapBounds`,
   * `profileBars` (up to 48 of `{ norm, color }`) and `profileLabel`. Street tiles are requested from CARTO
   * for the area shown, so pass only coordinates the rider agreed to share.
   */
  renderShareCard(specJson: string): Promise<RenderedShareCard>;
  shareImageFile(imagePath: string, caption: string | null): Promise<NativeShareResult>;
  saveShareCardToGallery(imagePath: string, displayName: string): Promise<string>;
  pickSharePhoto(): Promise<string | null>;
  addListener<K extends keyof Events>(event: K, listener: (data: Events[K]) => void): EventSubscription;
}

function loadModule(): ObdBluetoothModule | null {
  try {
    // Importing Expo's runtime itself can throw under Node and Jest.
    const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
    return requireOptionalNativeModule<ObdBluetoothModule>('ObdBluetooth');
  } catch {
    return null;
  }
}

const native = loadModule();
export const isAvailable = native !== null;

async function unavailable(): Promise<never> {
  throw new Error('Bluetooth requires an Android development build. Demo mode is available offline.');
}

export const ObdBluetooth: ObdBluetoothModule = native ?? {
  async getPermissionStatus() {
    return { bluetoothScan: false, bluetoothConnect: false, locationFine: false, bluetoothEnabled: false };
  },
  async getPairedDevices() { return []; },
  startWatchScan: unavailable,
  async stopWatchScan() {},
  connectWatch: unavailable,
  async disconnectWatch() {},
  async updateRideNotification() {},
  async updateWatchTelemetry() {},
  startScan: unavailable,
  async stopScan() {},
  connect: unavailable,
  async disconnect() {},
  sendCommand: unavailable,
  async isConnected() { return false; },
  async canDrawOverlays() { return false; },
  async requestOverlayPermission() {},
  async showOverlay() { return false; },
  async hideOverlay() {},
  async isOverlayVisible() { return false; },
  async updateOverlayData() {},
  async startRideService() {},
  async stopRideService() {},
  async renderShareCard() {
    throw new Error('Share card rendering requires the Android app build.');
  },
  async shareImageFile() {
    throw new Error('Image sharing requires the Android app build.');
  },
  async saveShareCardToGallery() {
    throw new Error('Saving to gallery requires the Android app build.');
  },
  async pickSharePhoto() {
    return null;
  },
  addListener() { return { remove() {} }; },
};

export default ObdBluetooth;
