import type { EventSubscription } from 'expo-modules-core';
import type {
  BluetoothDeviceInfo,
  GpsSample,
  ObdConnectionState,
  OverlayTelemetryPayload,
  PermissionStatusReport,
} from '@/types';

type Events = {
  onBluetoothStateChanged: { enabled: boolean };
  onBluetoothDeviceOnline: { address: string; name: string | null };
  onOverlayClosed: Record<string, never>;
  onDeviceFound: BluetoothDeviceInfo;
  onConnectionState: { state: ObdConnectionState; message?: string };
  onLog: { message: string };
  onBackgroundLocation: GpsSample;
  onRideTick: { timestamp: number };
  onObdPollTick: { timestamp: number };
};

export interface ObdBluetoothModule {
  getPermissionStatus(): Promise<PermissionStatusReport>;
  getPairedDevices(): Promise<BluetoothDeviceInfo[]>;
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
  addListener() { return { remove() {} }; },
};

export default ObdBluetooth;
