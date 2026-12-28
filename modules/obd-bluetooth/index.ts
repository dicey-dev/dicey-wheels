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

export type RideNotificationState = 'recording' | 'auto' | 'manual' | 'saving' | 'saved' | 'failed';

export interface ShareCapabilities {
  instagramInstalled: boolean;
  instagramDirectStoryConfigured?: boolean;
  xInstalled: boolean;
}

export interface RenderedShareCard {
  path: string;
  uri: string;
}

export interface NativeShareResult {
  launched: boolean;
  target: 'instagram' | 'x' | 'chooser';
  fallback: boolean;
  directStory?: boolean;
}

type Events = {
  onBluetoothStateChanged: { enabled: boolean };
  onBluetoothDeviceOnline: { address: string; name: string | null };
  onOverlayHighlight: Record<string, never>;
  onOverlayClosed: Record<string, never>;
  onDeviceFound: BluetoothDeviceInfo;
  onWatchFound: WatchDeviceInfo;
  onWatchState: { state: WatchConnectionState; message?: string | null };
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
  updateRideNotification(title: string, subtitle: string, state: RideNotificationState, watchMirror: boolean): Promise<void>;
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
  updateOverlayData(data: OverlayTelemetryPayload): Promise<void>;
  startRideService?(title: string, subtitle: string): Promise<void>;
  stopRideService?(): Promise<void>;
  getShareCapabilities(): Promise<ShareCapabilities>;
  renderShareCard(specJson: string): Promise<RenderedShareCard>;
  shareToInstagramStory(
    imagePath: string,
    isSticker: boolean,
    topColor: string,
    bottomColor: string
  ): Promise<NativeShareResult>;
  shareToX(imagePath: string, caption: string): Promise<NativeShareResult>;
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
  async getShareCapabilities() {
    return { instagramInstalled: false, instagramDirectStoryConfigured: false, xInstalled: false };
  },
  async renderShareCard() {
    throw new Error('Share card rendering requires the Android app build.');
  },
  async shareToInstagramStory() {
    throw new Error('Direct Instagram Story sharing requires the Android app build.');
  },
  async shareToX() {
    throw new Error('Direct X sharing requires the Android app build.');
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
