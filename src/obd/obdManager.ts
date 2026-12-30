import ObdBluetooth, { type ObdBluetoothModule } from '@modules/obd-bluetooth';
import type {
  BluetoothDeviceInfo, DtcCode, EcuInfo, GpsSample, ObdConnectionState, ObdLogEntry,
  ObdSnapshot, PidReading,
} from '@/types';
import { ObdProtocol, type ObdTransport } from './obdProtocol';
import { PID_REGISTRY } from './pidRegistry';
import { VirtualBikeTransport } from './virtualBike';

function emptySnapshot(): ObdSnapshot {
  return {
    timestamp: Date.now(), connected: false, transport: null, rawReadings: {},
    rpm: null, speedKmh: null, throttlePct: null, engineLoadPct: null, coolantTempC: null,
    intakeTempC: null, oilTempC: null, ambientTempC: null, mapKpa: null, mafGs: null,
    timingAdvanceDeg: null, fuelLevelPct: null, fuelRateLph: null, shortTermFuelTrimPct: null,
    longTermFuelTrimPct: null, lambda: null, batteryVoltage: null, barometricKpa: null,
    runTimeSec: null, o2Voltage: null, catalystTempC: null,
  };
}

function buildSnapshot(rawReadings: ObdSnapshot['rawReadings'], device: BluetoothDeviceInfo, ecu: EcuInfo): ObdSnapshot {
  const num = (pid: string) => rawReadings[pid]?.numericValue ?? null;
  return {
    timestamp: Date.now(), connected: true, transport: device.transport, rawReadings,
    rpm: num('010C'), speedKmh: num('010D'), throttlePct: num('0111') ?? num('0145'),
    engineLoadPct: num('0104') ?? num('0143'), coolantTempC: num('0105'), intakeTempC: num('010F'),
    oilTempC: num('015C'), ambientTempC: num('0146'), mapKpa: num('010B'), mafGs: num('0110'),
    timingAdvanceDeg: num('010E'), fuelLevelPct: num('012F'), fuelRateLph: num('015E'),
    shortTermFuelTrimPct: num('0106'), longTermFuelTrimPct: num('0107'),
    lambda: num('0124') ?? num('0134') ?? num('0144'), batteryVoltage: num('0142') ?? ecu.batteryVoltage,
    barometricKpa: num('0133'), runTimeSec: num('011F'), o2Voltage: num('0114'), catalystTempC: num('013C'),
  };
}

type Listener<T> = (value: T) => void;

class Signal<T> {
  private listeners = new Set<Listener<T>>();
  subscribe(listener: Listener<T>) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  emit(value: T) {
    this.listeners.forEach(listener => listener(value));
  }
}

const slow = ['0105', '010F', '015C', '0146', '0142', '012F', '0133', '011F', '013C', '0101'];

const FAST_TTL_MS = 3000;
const MEDIUM_TTL_MS = 10_000;
const SLOW_TTL_MS = 45_000;

function ttlForPid(pid: string): number {
  const priority = PID_REGISTRY[pid]?.priority;
  if (priority === 'fast') return FAST_TTL_MS;
  if (priority === 'medium') return MEDIUM_TTL_MS;
  return SLOW_TTL_MS;
}

function tiers(pids: string[]) {
  const fast = pids.filter(pid => PID_REGISTRY[pid]?.priority === 'fast');
  const medium = pids.filter(pid => PID_REGISTRY[pid]?.priority === 'medium');
  const periodic = slow.filter(pid => pids.includes(pid));
  const assigned = new Set([...fast, ...medium, ...periodic]);
  return { fast, medium, periodic, remaining: pids.filter(pid => !assigned.has(pid)) };
}

export class ObdManager {
  private state: ObdConnectionState = 'disconnected';
  private device: BluetoothDeviceInfo | null = null;
  private snapshot = emptySnapshot();
  private ecu: EcuInfo | null = null;
  private logs: ObdLogEntry[] = [];
  private logId = 0;
  private transport: ObdTransport | null = null;
  private protocol: ObdProtocol | null = null;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private pollGroups: ReturnType<typeof tiers> | null = null;
  private pollTick = 0;
  private pollingInFlight = false;
  private finishScan?: () => void;
  private subscriptions: { remove(): void }[] = [];
  private readonly states = new Signal<ObdConnectionState>();
  private readonly snapshots = new Signal<ObdSnapshot>();
  private readonly ecuChanges = new Signal<EcuInfo | null>();
  private readonly logChanges = new Signal<ObdLogEntry[]>();
  private readonly devices = new Signal<BluetoothDeviceInfo>();

  constructor(private readonly native: ObdBluetoothModule = ObdBluetooth) {}

  getState() { return this.state; }
  getSnapshot() { return this.snapshot; }
  getEcuInfo() { return this.ecu; }
  getLogs() { return this.logs; }
  getDevice() { return this.device; }
  getPermissionStatus() { return this.native.getPermissionStatus(); }
  getPairedDevices() { return this.native.getPairedDevices(); }
  onStateChange(listener: Listener<ObdConnectionState>) { return this.states.subscribe(listener); }
  onSnapshot(listener: Listener<ObdSnapshot>) { return this.snapshots.subscribe(listener); }
  onEcuInfo(listener: Listener<EcuInfo | null>) { return this.ecuChanges.subscribe(listener); }
  onLogs(listener: Listener<ObdLogEntry[]>) { return this.logChanges.subscribe(listener); }
  onDeviceFound(listener: Listener<BluetoothDeviceInfo>) { return this.devices.subscribe(listener); }

  getSimulatedGps(): GpsSample | null {
    return this.state === 'connected' && this.transport instanceof VirtualBikeTransport
      ? this.transport.getSimulatedGps() : null;
  }

  private setState(state: ObdConnectionState) {
    if (this.state === state) return;
    this.state = state;
    this.states.emit(state);
  }

  private log(direction: ObdLogEntry['direction'], text: string) {
    const entry = { id: String(++this.logId), timestamp: Date.now(), direction, text };
    this.logs = [...this.logs.slice(-199), entry];
    this.logChanges.emit(this.logs);
  }

  async scanDevices(durationMs = 10000, onDevice?: Listener<BluetoothDeviceInfo>): Promise<BluetoothDeviceInfo[]> {
    if (this.transport || this.finishScan) throw new Error('Bluetooth is busy');
    const found = new Map<string, BluetoothDeviceInfo>();
    const subscription = this.native.addListener('onDeviceFound', device => {
      if (found.has(device.id)) return;
      found.set(device.id, device);
      this.devices.emit(device);
      onDevice?.(device);
    });
    const stopped = new Promise<void>(resolve => { this.finishScan = resolve; });
    this.setState('scanning');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.native.startScan(durationMs);
      timeout = setTimeout(() => this.finishScan?.(), durationMs);
      await stopped;
      return [...found.values()];
    } catch (e) {
      this.log('error', String(e));
      this.setState('error');
      throw e;
    } finally {
      clearTimeout(timeout);
      subscription.remove();
      this.finishScan = undefined;
      if (this.state === 'scanning') this.setState('disconnected');
    }
  }

  async stopScan(): Promise<void> {
    if (!this.finishScan) return;
    this.finishScan();
    await this.native.stopScan();
  }

  connectSimulator() {
    return this.connect({ id: 'simulator', name: 'Virtual Bike Simulator', address: 'simulator', transport: 'simulator' });
  }

  async connect(device: BluetoothDeviceInfo): Promise<void> {
    const session = ++this.generation;
    await this.close();
    if (session !== this.generation) return;
    this.device = device;
    this.setState('connecting');
    const transport = device.transport === 'simulator' ? new VirtualBikeTransport() : this.native;
    this.transport = transport;
    try {
      if (device.transport !== 'simulator') {
        this.subscriptions.push(
          this.native.addListener('onLog', ({ message }) => this.log('info', message)),
          this.native.addListener('onConnectionState', ({ state, message }) => {
            if ((state === 'disconnected' || state === 'error') && this.state === 'connected') {
              void this.fail(session, message ?? 'Bluetooth disconnected');
            }
          }),
        );
        await this.native.connect(device.address, device.transport);
      }
      if (session !== this.generation) return;
      this.setState('initializing');
      const protocol = new ObdProtocol({
        sendCommand: async (cmd, timeout) => {
          if (session !== this.generation) throw new Error('Connection closed');
          this.log('tx', cmd);
          const reply = await transport.sendCommand(cmd, timeout);
          if (session !== this.generation) throw new Error('Connection closed');
          this.log('rx', reply);
          return reply;
        },
      });
      const ecu = await protocol.initialize();
      if (session !== this.generation) return;
      this.protocol = protocol;
      this.ecu = ecu;
      this.ecuChanges.emit(ecu);
      // The handshake is complete. Publish the ignition edge before the first PID batch.
      this.snapshot = buildSnapshot({}, device, ecu);
      this.snapshots.emit(this.snapshot);
      this.setState('connected');
      this.log('info', `Connected to ${device.name} • ${ecu.supportedPids.length} PIDs`);
      this.pollGroups = tiers(ecu.supportedPids);
      this.pollTick = 0;
      await this.poll(session, this.pollGroups, 0);
    } catch (e) {
      if (session !== this.generation) return;
      await this.fail(session, String(e));
      throw e;
    }
  }

  /**
   * Drives a single poll cycle from an external background-capable scheduler (e.g. Android
   * Foreground Service heartbeat) when JS setTimeout timers are suspended while backgrounded.
   */
  triggerPollCycle(): Promise<void> {
    if (this.state !== 'connected' || this.pollingInFlight || !this.pollGroups) {
      return Promise.resolve();
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    const session = this.generation;
    const groups = this.pollGroups;
    const nextTick = this.pollTick;
    return this.poll(session, groups, nextTick).catch(e => this.fail(session, String(e)));
  }

  private async poll(session: number, groups: ReturnType<typeof tiers>, tick: number): Promise<void> {
    const { protocol, device, ecu } = this;
    if (session !== this.generation || !protocol || !device || !ecu || this.pollingInFlight) return;
    this.pollingInFlight = true;
    try {
      const { fast, medium, periodic, remaining } = groups;
      const commands = [...fast];
      if (device.transport === 'simulator' && tick === 0) commands.push(...medium, ...periodic, ...remaining);
      else {
        if (medium.length) commands.push(medium[tick % medium.length]);
        if (periodic.length && tick % 2 === 0) commands.push(periodic[(tick / 2) % periodic.length]);
        if (remaining.length) commands.push(remaining[tick % remaining.length]);
      }
      const readings = { ...this.snapshot.rawReadings };
      let info = ecu;
      for (const pid of commands) {
        const reading = await protocol.readPid(pid);
        if (session !== this.generation) return;
        if (!reading) {
          delete readings[pid];
          continue;
        }
        readings[pid] = withExtrema(reading, readings[pid]);
        if (pid === '0101') {
          const status = parseInt(reading.rawHex.slice(0, 2), 16);
          info = { ...info, milOn: !!(status & 128), dtcCount: status & 127 };
        }
      }
      const now = Date.now();
      for (const [pid, reading] of Object.entries(readings)) {
        if (now - reading.timestamp > ttlForPid(pid)) {
          delete readings[pid];
        }
      }
      if (tick && tick % 20 === 0 && !readings['0142']) {
        info = { ...info, batteryVoltage: await protocol.readVoltage() };
      }
      if (session !== this.generation) return;
      if (info !== ecu) {
        this.ecu = info;
        this.ecuChanges.emit(info);
      }
      this.snapshot = buildSnapshot(readings, device, info);
      this.snapshots.emit(this.snapshot);
      this.pollTick = tick + 1;
      if (session === this.generation) {
        this.timer = setTimeout(() => {
          this.poll(session, groups, this.pollTick).catch(e => this.fail(session, String(e)));
        }, device.transport === 'simulator' ? 100 : 20);
      }
    } finally {
      this.pollingInFlight = false;
    }
  }

  private async fail(session: number, reason: string) {
    if (session !== this.generation) return;
    this.log('error', reason);
    const closing = ++this.generation;
    await this.close();
    if (closing === this.generation) this.setState('error');
  }

  private async close() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pollGroups = null;
    this.pollTick = 0;
    this.pollingInFlight = false;
    this.subscriptions.splice(0).forEach(s => s.remove());
    const transport = this.transport;
    this.transport = this.protocol = this.device = this.ecu = null;
    this.snapshot = emptySnapshot();
    if (transport) {
      this.snapshots.emit(this.snapshot);
      this.ecuChanges.emit(null);
    }
    try {
      if (transport) await transport.disconnect();
      else if (this.finishScan) await this.stopScan();
    } catch (e) {
      this.log('error', String(e));
    }
  }

  async disconnect(): Promise<void> {
    const closing = ++this.generation;
    await this.close();
    if (closing === this.generation) this.setState('disconnected');
  }

  private requireProtocol(): ObdProtocol {
    if (!this.protocol) throw new Error('OBD adapter is disconnected');
    return this.protocol;
  }

  async sendRawCommand(cmd: string, timeoutMs = 4000) {
    return this.requireProtocol().sendCommand(cmd, timeoutMs);
  }
  async readDtcs(): Promise<DtcCode[]> {
    return this.requireProtocol().readDtcs();
  }
  async clearDtcs(): Promise<boolean> {
    const protocol = this.requireProtocol();
    const cleared = await protocol.clearDtcs();
    if (cleared && this.protocol === protocol && this.ecu) {
      this.ecu = { ...this.ecu, milOn: false, dtcCount: 0 };
      this.ecuChanges.emit(this.ecu);
    }
    return cleared;
  }
}

function withExtrema(reading: PidReading, previous?: PidReading): PidReading {
  const n = reading.numericValue;
  if (n === null || !previous) return reading;
  return { ...reading, minSeen: Math.min(n, previous.minSeen ?? n), maxSeen: Math.max(n, previous.maxSeen ?? n) };
}

export const obdManager = new ObdManager();
