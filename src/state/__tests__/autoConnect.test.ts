import { DEFAULT_APP_SETTINGS } from '@/config/bikeProfile';
import type { AppSettings, ObdConnectionState } from '@/types';
import { AutoConnectSupervisor } from '../autoConnect';

const saved: AppSettings = {
  ...DEFAULT_APP_SETTINGS,
  lastDeviceTransport: 'ble',
  lastDeviceId: 'ble:AA:BB:CC:DD:EE:FF',
  lastDeviceName: 'My adapter',
};

function setup() {
  const manager = {
    getState: jest.fn((): ObdConnectionState => 'disconnected'),
    getPermissionStatus: jest.fn(async () => ({
      bluetoothConnect: true, bluetoothEnabled: true, bluetoothScan: false, locationFine: false,
    })),
    connect: jest.fn(async () => {}),
  };
  const report = jest.fn();
  return { manager, report, supervisor: new AutoConnectSupervisor(manager, report) };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('launch and simultaneous radio events only initiate one silent connection', async () => {
  const { manager, supervisor } = setup();
  supervisor.configure(saved);
  supervisor.deviceOnline('AA:BB:CC:DD:EE:FF');
  await supervisor.attempt();
  await settle();
  expect(manager.connect).toHaveBeenCalledTimes(1);
  expect(manager.connect).toHaveBeenCalledWith({
    id: saved.lastDeviceId, name: saved.lastDeviceName, transport: 'ble', address: 'AA:BB:CC:DD:EE:FF',
  });
});

test('manual disconnect cancels a pending permission check until the saved device comes online', async () => {
  const { manager, supervisor } = setup();
  supervisor.configure(saved);
  supervisor.disconnect();
  await settle();
  supervisor.deviceOnline('00:11:22:33:44:55');
  await supervisor.attempt();
  expect(manager.connect).not.toHaveBeenCalled();
  supervisor.deviceOnline('aa:bb:cc:dd:ee:ff');
  await settle();
  expect(manager.connect).toHaveBeenCalledTimes(1);
});

test('ignores simulators and resumes after reconnect is switched back on', async () => {
  const { manager, supervisor } = setup();
  supervisor.configure({ ...saved, lastDeviceTransport: 'simulator' });
  await supervisor.attempt();
  supervisor.disconnect();
  supervisor.configure({ ...saved, autoReconnect: false });
  await supervisor.attempt();
  expect(manager.getPermissionStatus).not.toHaveBeenCalled();
  supervisor.configure(saved);
  await settle();
  expect(manager.connect).toHaveBeenCalledTimes(1);
});

test('does not interrupt a scan or another connection and retries after a failure', async () => {
  const { manager, report, supervisor } = setup();
  supervisor.configure(saved);
  manager.getState.mockReturnValue('scanning');
  await settle();
  manager.getState.mockReturnValue('connecting');
  await supervisor.attempt();
  expect(manager.connect).not.toHaveBeenCalled();
  manager.getState.mockReturnValue('error');
  manager.connect.mockRejectedValueOnce(new Error('out of range'));
  await supervisor.attempt();
  expect(report).toHaveBeenLastCalledWith('Waiting for My adapter');
  await supervisor.attempt();
  expect(manager.connect).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenLastCalledWith(null);
});

test('native and JS heartbeats share one six-second retry schedule', async () => {
  const { manager, supervisor } = setup();
  const now = jest.spyOn(Date, 'now').mockReturnValue(10000);
  try {
    supervisor.configure(saved);
    await settle();
    supervisor.retryIfDue(15999);
    expect(manager.connect).toHaveBeenCalledTimes(1);
    now.mockReturnValue(16000);
    supervisor.retryIfDue(16000);
    await settle();
    supervisor.retryIfDue(16010);
    expect(manager.connect).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});
