import { DEFAULT_BIKE_PROFILE as bike } from '@/config/bikeProfile';
import { expectedRpmForGear } from '@/telemetry/gearEstimator';
import ObdBluetooth, { type ObdBluetoothModule } from '@modules/obd-bluetooth';
import type { BluetoothDeviceInfo, ObdConnectionState, ObdSnapshot } from '@/types';
import { ObdManager, ObdProtocol, VirtualBikeTransport } from '..';

const device: BluetoothDeviceInfo = { id: 'classic:01', address: '01', name: 'OBD', transport: 'classic' };

function nativeStub() {
  const sim = new VirtualBikeTransport();
  const sendCommand = jest.fn((cmd: string, timeout: number) => sim.sendCommand(cmd, timeout));
  const native: ObdBluetoothModule = {
    ...ObdBluetooth,
    connect: () => sim.connect(),
    disconnect: () => sim.disconnect(),
    startScan: jest.fn(async () => {}),
    stopScan: jest.fn(async () => {}),
    sendCommand,
  };
  return { native, sendCommand, sim };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(0);
});
afterEach(() => { jest.useRealTimers(); });

test('simulates the full setup sequence and every announced PID', async () => {
  const sim = new VirtualBikeTransport();
  const send = jest.spyOn(sim, 'sendCommand');
  const protocol = new ObdProtocol(sim);
  const ecu = await protocol.initialize();
  expect(send.mock.calls.slice(0, 8).map(([cmd]) => cmd)).toEqual([
    'ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATST32', 'ATSP0',
  ]);
  expect(ecu).toMatchObject({
    vin: '000DEM00000000001', calibrationId: 'DEMO-400-OBD2-V1', ecuName: 'VIRTUAL-ECU-400',
    milOn: false, dtcCount: 0, batteryVoltage: 14.1, protocol: expect.stringContaining('CAN'),
  });
  expect(ecu.supportedPids.length).toBeGreaterThanOrEqual(28);
  expect(ecu.supportedPids).toContain('01A6');
  for (const pid of ecu.supportedPids) expect(await protocol.readPid(pid)).not.toBeNull();
  expect(await protocol.readDtcs()).toEqual([]);
  expect(await protocol.clearDtcs()).toBe(true);
  expect(await sim.sendCommand('01FF')).toBe('NO DATA');
  await sim.disconnect();
  await expect(sim.sendCommand('010C')).rejects.toThrow('disconnected');
});

test('speed, RPM, temperature, and GPS progress with elapsed time, independent of polling', async () => {
  const sim = new VirtualBikeTransport();
  const protocol = new ObdProtocol(sim);
  const start = sim.getSimulatedGps();
  expect(start.speedKmh).toBe(0);
  expect((await protocol.readPid('010C'))?.value).toBe(1450);
  expect((await protocol.readPid('0105'))?.value).toBe(58);
  jest.setSystemTime(6000);
  expect((await protocol.readPid('010C'))?.numericValue).toBeCloseTo(expectedRpmForGear(49, 2, bike), 0);
  jest.setSystemTime(20000);
  expect((await protocol.readPid('010D'))?.value).toBe(124);
  const gps = sim.getSimulatedGps();
  expect(gps.speedKmh).toBe(124);
  expect(gps.latitude).not.toBe(start.latitude);
  expect(gps.longitude).not.toBe(start.longitude);
  expect(gps.headingDeg).toBeGreaterThanOrEqual(0);
  jest.setSystemTime(26000);
  expect((await protocol.readPid('015E'))?.value).toBe(0);
  jest.setSystemTime(350000);
  expect((await protocol.readPid('0105'))?.value).toBe(91);
});

test('manager publishes immutable snapshots, extrema and a bounded command log, then stops', async () => {
  const manager = new ObdManager();
  const states: ObdConnectionState[] = [];
  const readings: ObdSnapshot[] = [];
  manager.onStateChange(s => states.push(s));
  const unsubscribe = manager.onSnapshot(s => readings.push(s));
  await manager.connectSimulator();
  expect(states).toEqual(['connecting', 'initializing', 'connected']);
  expect(manager.getSimulatedGps()).not.toBeNull();
  expect(manager.getSnapshot().transport).toBe('simulator');
  expect(Object.keys(manager.getSnapshot().rawReadings)).toHaveLength(manager.getEcuInfo()!.supportedPids.length);
  expect(await manager.sendRawCommand('atrv')).toBe('14.1V');
  expect(await manager.readDtcs()).toEqual([]);
  expect(await manager.clearDtcs()).toBe(true);
  await jest.advanceTimersByTimeAsync(6000);
  expect(readings[0]).toMatchObject({ connected: true, rpm: null, speedKmh: null });
  expect(readings[1].rpm).toBe(1450);
  expect(readings[1].rawReadings['010C'].maxSeen).toBe(1450);
  const { minSeen, maxSeen } = manager.getSnapshot().rawReadings['010C'];
  expect(minSeen).toBe(bike.idleRpm);
  expect(maxSeen).toBe(Math.max(...readings.map(s => s.rpm ?? 0)));
  expect(maxSeen).toBeLessThanOrEqual(bike.shiftLightRpm);
  expect(manager.getLogs()).toHaveLength(200);
  unsubscribe();
  const count = readings.length;
  await manager.disconnect();
  await jest.advanceTimersByTimeAsync(1000);
  expect(readings.length).toBe(count);
  expect(manager.getState()).toBe('disconnected');
  expect(manager.getSnapshot().rawReadings).toEqual({});
  expect(manager.getSimulatedGps()).toBeNull();
  expect(manager.getEcuInfo()).toBeNull();
  expect(jest.getTimerCount()).toBe(0);
  await expect(manager.sendRawCommand('010C')).rejects.toThrow('disconnected');
});

test('physical polling prioritizes fast sensors and sweeps uncatalogued data', async () => {
  const { native, sim, sendCommand } = nativeStub();
  sendCommand.mockImplementation(async cmd => {
    if (cmd === '01A0') return '41A004000002';
    if (cmd === '01BF') return '41BFDEADBEEF';
    return sim.sendCommand(cmd);
  });
  const manager = new ObdManager(native);
  await manager.connect(device);
  await jest.advanceTimersByTimeAsync(1200);
  const pids = sendCommand.mock.calls.map(([pid]) => pid);
  const count = (target: string) => pids.filter(p => p === target).length;
  expect(count('010C')).toBeGreaterThan(count('0106'));
  expect(count('010C')).toBeGreaterThan(count('0105'));
  expect(manager.getSnapshot().rawReadings['01BF']?.value).toBe('DEADBEEF');
  expect(Object.keys(manager.getSnapshot().rawReadings).sort()).toEqual(manager.getEcuInfo()?.supportedPids);
  expect(manager.getSimulatedGps()).toBeNull();
  await manager.disconnect();
});

test('a cancelled initialization cannot overwrite a new session', async () => {
  const { native, sendCommand } = nativeStub();
  let release!: (reply: string) => void;
  const delayed = new Promise<string>(resolve => { release = resolve; });
  sendCommand.mockReturnValueOnce(delayed);
  const manager = new ObdManager(native);
  const pending = manager.connect(device);
  await jest.advanceTimersByTimeAsync(1);
  expect(manager.getState()).toBe('initializing');
  await manager.connectSimulator();
  release('OBD-II');
  await pending;
  expect(manager.getSnapshot().transport).toBe('simulator');
  expect(manager.getState()).toBe('connected');
  await manager.disconnect();
});

test('transport failure stops polling and releases the connection', async () => {
  const { native, sendCommand } = nativeStub();
  const release = jest.spyOn(native, 'disconnect');
  const manager = new ObdManager(native);
  await manager.connect(device);
  sendCommand.mockRejectedValueOnce(new Error('link lost'));
  await jest.advanceTimersByTimeAsync(40);
  expect(manager.getState()).toBe('error');
  expect(manager.getSnapshot().connected).toBe(false);
  expect(release).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('stopping a scan resolves the pending discovery and removes the listener', async () => {
  const { native } = nativeStub();
  const remove = jest.fn();
  let emit!: (d: BluetoothDeviceInfo) => void;
  native.addListener = (event, listener) => {
    if (event === 'onDeviceFound') emit = listener as typeof emit;
    return { remove };
  };
  const manager = new ObdManager(native);
  const pending = manager.scanDevices(5000);
  emit(device);
  emit(device);
  emit({ ...device, id: 'ble:01', transport: 'ble' });
  await manager.stopScan();
  expect(await pending).toHaveLength(2);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(manager.getState()).toBe('disconnected');
  expect(jest.getTimerCount()).toBe(0);
});

test('non-native environments can check permissions and use demo mode after a failed connection', async () => {
  const manager = new ObdManager();
  expect(await manager.getPairedDevices()).toEqual([]);
  expect((await manager.getPermissionStatus()).bluetoothEnabled).toBe(false);
  await expect(manager.connect(device)).rejects.toThrow('Android');
  expect(manager.getState()).toBe('error');
  await manager.connectSimulator();
  expect(manager.getSnapshot().connected).toBe(true);
  await manager.disconnect();
});

test('scan expiry releases listeners and permits a new connection', async () => {
  const { native } = nativeStub();
  const manager = new ObdManager(native);
  const scan = manager.scanDevices(500);
  expect(manager.getState()).toBe('scanning');
  await jest.advanceTimersByTimeAsync(500);
  expect(await scan).toEqual([]);
  expect(manager.getState()).toBe('disconnected');
  await manager.connect(device);
  expect(manager.getState()).toBe('connected');
  await manager.disconnect();
});

test('reads monitor bits and refreshes adapter voltage when PID 0142 is missing', async () => {
  const { native, sendCommand, sim } = nativeStub();
  let volts = 12.8;
  sendCommand.mockImplementation(async cmd => {
    if (cmd === '0100') return '410080100000';
    if (cmd === '0101') return '410182070000';
    if (cmd === 'ATRV') return volts + 'V';
    return sim.sendCommand(cmd);
  });
  const manager = new ObdManager(native);
  await manager.connect(device);
  expect(manager.getEcuInfo()).toMatchObject({ milOn: true, dtcCount: 2 });
  expect(manager.getSnapshot().batteryVoltage).toBe(12.8);
  volts = 14.2;
  await jest.advanceTimersByTimeAsync(400);
  expect(manager.getSnapshot().batteryVoltage).toBe(14.2);
  await manager.disconnect();
});

test('invalidates cached RPM and speed when PID reads fail after ignition loss', async () => {
  const { native, sendCommand, sim } = nativeStub();
  let ignitionOn = true;
  sendCommand.mockImplementation(async cmd => {
    if (!ignitionOn && (cmd === '010C' || cmd === '010D')) return 'NO DATA';
    if (cmd === '010C') return '410C3E80'; // 4000 RPM
    if (cmd === '010D') return '410D50';   // 80 km/h
    return sim.sendCommand(cmd);
  });
  const manager = new ObdManager(native);
  await manager.connect(device);
  expect(manager.getSnapshot().rpm).toBe(4000);
  expect(manager.getSnapshot().speedKmh).toBe(80);
  ignitionOn = false;
  await jest.advanceTimersByTimeAsync(100);
  expect(manager.getSnapshot().rpm).toBeNull();
  expect(manager.getSnapshot().speedKmh).toBeNull();
  await manager.disconnect();
});

test('triggerPollCycle executes a fresh poll cycle without relying on setTimeout', async () => {
  const { native, sendCommand, sim } = nativeStub();
  let rpmHex = '410C1F40'; // 2000 RPM
  sendCommand.mockImplementation(async cmd => {
    if (cmd === '010C') return rpmHex;
    return sim.sendCommand(cmd);
  });
  const manager = new ObdManager(native);
  await manager.connect(device);
  expect(manager.getSnapshot().rpm).toBe(2000);
  rpmHex = '410C4E20'; // 5000 RPM
  await manager.triggerPollCycle();
  expect(manager.getSnapshot().rpm).toBe(5000);
  await manager.disconnect();
});

test('simulated ECU follows all six default ratios during the sprint', async () => {
  const sim = new VirtualBikeTransport();
  const protocol = new ObdProtocol(sim);
  const gears = new Set<number | null>();
  for (let ms = 4000; ms <= 20000; ms += 500) {
    jest.setSystemTime(ms);
    const rpm = (await protocol.readPid('010C'))!.numericValue;
    const speed = sim.getSimulatedGps().speedKmh!;
    const gear = bike.gearRatios.findIndex((_, i) => Math.abs(rpm! - expectedRpmForGear(speed, i + 1, bike)) < 0.5) + 1;
    gears.add(gear);
    expect(rpm).toBeCloseTo(expectedRpmForGear(speed, gear!, bike), 0);
  }
  expect([...gears]).toEqual([1, 2, 3, 4, 5, 6]);
});
