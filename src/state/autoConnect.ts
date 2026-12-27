import type { ObdManager } from '@/obd';
import type { AppSettings, BluetoothDeviceInfo } from '@/types';

type Connection = Pick<ObdManager, 'getState' | 'getPermissionStatus' | 'connect'>;

/** One owner for launch, timer, app foreground and Bluetooth-triggered retries. */
export class AutoConnectSupervisor {
  private device: BluetoothDeviceInfo | null = null;
  private suspended = false;
  private manual = false;
  private attempting = false;
  private lastAttemptMs = -Infinity;

  constructor(
    private readonly manager: Connection,
    private readonly report: (status: string | null) => void
  ) {}

  configure(settings: AppSettings): void {
    const { autoReconnect, lastDeviceId: id, lastDeviceTransport: transport } = settings;
    if (!autoReconnect) this.suspended = false;
    if (!autoReconnect || !id || !transport || transport === 'simulator') {
      this.clear();
      return;
    }
    const address = id.replace(/^(classic|ble):/i, '');
    this.device = { id, transport, address, name: settings.lastDeviceName || address };
    void this.attempt();
  }

  clear(): void {
    this.device = null;
    this.report(null);
  }

  disconnect(): void {
    this.suspended = true;
    this.report(null);
  }

  async manualConnect(connect: () => Promise<void>): Promise<void> {
    this.manual = true;
    this.suspended = false;
    this.report(null);
    try {
      await connect();
    } finally {
      this.manual = false;
    }
  }

  deviceOnline(address: string): void {
    if (address.toUpperCase() === this.device?.address.toUpperCase()) this.suspended = false;
    void this.attempt();
  }

  private canAttempt(device: BluetoothDeviceInfo): boolean {
    const state = this.manager.getState();
    return this.device === device && !this.suspended && !this.manual &&
      (state === 'disconnected' || state === 'error');
  }

  /** Both native heartbeats and the JS timer can fire while the app is visible. */
  retryIfDue(nowMs: number): void {
    if (nowMs - this.lastAttemptMs >= 6000) void this.attempt(nowMs);
  }

  async attempt(nowMs = Date.now()): Promise<void> {
    const device = this.device;
    if (!device || this.attempting || !this.canAttempt(device)) return;
    this.attempting = true;
    this.lastAttemptMs = nowMs;
    try {
      // Never show a permission prompt on a silent retry. A scan or manual action
      // may have started while the bridge was checking the radio.
      const permissions = await this.manager.getPermissionStatus();
      if (!this.canAttempt(device)) return;
      if (!permissions.bluetoothConnect || !permissions.bluetoothEnabled) {
        this.report(permissions.bluetoothConnect ? 'Waiting for Bluetooth' : 'Bluetooth permission required');
        return;
      }
      this.report(`Connecting to ${device.name}…`);
      await this.manager.connect(device);
      if (this.device === device) this.report(null);
    } catch {
      if (this.canAttempt(device)) this.report(`Waiting for ${device.name}`);
    } finally {
      this.attempting = false;
    }
  }
}
