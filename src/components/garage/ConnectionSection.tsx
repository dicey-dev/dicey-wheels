import { memo, useCallback, useState } from 'react';
import { Alert, AppState, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { isAvailable } from '@modules/obd-bluetooth';
import { MotorcycleIcon } from '@/components/icons/DiceyIcons';
import { ActionButton } from '@/components/live/shared';
import { obdManager } from '@/obd/obdManager';
import type { AppContextValue } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body, fonts, label, numeral } from '@/theme/typography';
import type { BluetoothDeviceInfo, ObdConnectionState, PermissionStatusReport } from '@/types';
import { DeviceRow } from './DeviceRow';
import { HubRow } from './HubRow';
import { Disclosure, Rows, saveSettings, SettingRow, Steps, ToggleRow } from './ui';

const STATUS: Record<ObdConnectionState, { text: string; color: string }> = {
  connected: { text: 'Connected', color: colors.green },
  disconnected: { text: 'Not connected', color: colors.textMuted },
  error: { text: 'Link lost', color: colors.warning },
  scanning: { text: 'Scanning…', color: colors.accentBright },
  connecting: { text: 'Connecting…', color: colors.accentBright },
  initializing: { text: 'Talking to the ECU…', color: colors.accentBright },
};
const HOOKUP = [
  'With the ignition off, locate the red 6-pin Euro 5 connector under the seat.',
  'Attach the 6-pin to 16-pin adapter, then plug in your Bluetooth OBD-II adapter.',
  'Turn the ignition on. Pair Classic adapters in Android Bluetooth settings, or scan here for BLE. Tap your adapter to connect.',
];
const TRANSPORTS = { classic: 'Bluetooth Classic', ble: 'Bluetooth LE', simulator: 'Simulated telemetry' };
const CHECKS = [
  ['bluetoothEnabled', 'Bluetooth on'], ['bluetoothScan', 'Bluetooth scan'],
  ['bluetoothConnect', 'Bluetooth connect'], ['locationFine', 'Precise location'],
] as const;

function isAdapter(device: BluetoothDeviceInfo) {
  return /obd|can|ecu|diag|scan/i.test(device.name);
}

function prioritize(a: BluetoothDeviceInfo, b: BluetoothDeviceInfo) {
  return Number(isAdapter(b)) - Number(isAdapter(a)) || a.name.localeCompare(b.name);
}

function DeviceList({ devices, busy, pending, onSelect }: {
  devices: BluetoothDeviceInfo[];
  busy: boolean;
  pending: string | null;
  onSelect: (device: BluetoothDeviceInfo) => void;
}) {
  return devices.map(device => (
    <DeviceRow key={device.id} name={device.name || device.address} likely={isAdapter(device)}
      detail={[device.transport === 'ble' ? 'BLE' : 'Classic', device.address,
        device.rssi != null && `${device.rssi} dBm`].filter(Boolean).join(' · ')}
      busy={busy} connecting={pending === device.id} onPress={() => onSelect(device)} />
  ));
}

type ConnectionProps = Pick<AppContextValue,
  'settings' | 'updateSettings' | 'obdState' | 'obdDevice' | 'ecuInfo' | 'autoConnectStatus' |
  'requestBluetoothPermissions' | 'connectDevice' | 'disconnectObd'
> & {
  voltage: number | null;
  open: boolean;
  onToggle: () => void;
  /** A demo ride must not turn into a real one halfway, or the other way round. */
  rideActive: boolean;
};

export const ConnectionSection = memo(function ConnectionSection({
  settings, updateSettings, obdState, obdDevice, ecuInfo, autoConnectStatus, voltage,
  requestBluetoothPermissions, connectDevice, disconnectObd, rideActive, open, onToggle,
}: ConnectionProps) {
  const [permissions, setPermissions] = useState<PermissionStatusReport | null>(null);
  const [paired, setPaired] = useState<BluetoothDeviceInfo[]>([]);
  const [nearby, setNearby] = useState<BluetoothDeviceInfo[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const connected = obdState === 'connected';
  const scanning = obdState === 'scanning';
  const changing = obdState === 'initializing' || obdState === 'connecting' || pending !== null;
  const busy = changing || requesting || stopping;
  const demo = connected && obdDevice?.transport === 'simulator';

  const refresh = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const status = await obdManager.getPermissionStatus();
      setPermissions(status);
      if (status.bluetoothConnect && status.bluetoothEnabled) {
        const devices = await obdManager.getPairedDevices();
        setPaired(devices.filter(device => device.transport === 'classic').sort(prioritize));
      } else {
        setPaired([]);
        if (manual) Alert.alert('Bluetooth unavailable', status.bluetoothConnect
          ? 'Turn on Bluetooth in Android settings.' : 'Request Bluetooth permissions first.');
      }
    } catch {
      if (manual) Alert.alert('Could not load paired devices', 'Check Bluetooth settings and try again.');
    } finally {
      if (manual) setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => {
      subscription.remove();
      if (obdManager.getState() === 'scanning') void obdManager.stopScan().catch(() => {});
    };
  }, [refresh]));

  const request = async () => {
    setRequesting(true);
    try {
      if (!(await requestBluetoothPermissions())) {
        Alert.alert('Some permissions are off', 'Allow Nearby devices and location in Android app settings.');
      }
      await refresh();
    } finally {
      setRequesting(false);
    }
  };

  const toggleScan = async () => {
    if (scanning) {
      setStopping(true);
      try {
        await obdManager.stopScan();
      } catch {
        Alert.alert('Could not stop scanning', 'Discovery ends automatically after 10 seconds.');
      } finally {
        setStopping(false);
      }
      return;
    }
    setNearby([]);
    try {
      await obdManager.scanDevices(10000, device => {
        setNearby(found => [...(found ?? []), device].sort(prioritize));
      });
    } catch (error) {
      setNearby(null);
      Alert.alert('Scan failed', error instanceof Error ? error.message : 'Check Bluetooth and nearby device permissions.');
      void refresh();
    }
  };

  const connect = async (device: BluetoothDeviceInfo) => {
    setPending(device.id);
    try {
      if (scanning) await obdManager.stopScan();
      await connectDevice(device);
    } catch (error) {
      const hint = 'Check the ignition, adapter power and Bluetooth pairing.';
      Alert.alert('Could not connect', error instanceof Error ? `${hint}\n\n${error.message}` : hint);
    } finally {
      setPending(null);
      void refresh();
    }
  };

  const disconnect = async () => {
    setPending('disconnect');
    try {
      await disconnectObd();
    } catch {
      Alert.alert('Could not disconnect', 'Please try again.');
    } finally {
      setPending(null);
    }
  };

  const { text, color } = STATUS[obdState];
  const status = demo ? 'Demo running' : connected && obdDevice ? `Connected · ${obdDevice.name}`
    : obdState === 'disconnected' && autoConnectStatus ? autoConnectStatus : text;
  const details = [
    ['Protocol', ecuInfo?.protocol],
    ['VIN', ecuInfo?.vin],
    ['Parameters', ecuInfo?.supportedPids.length],
    ['Battery', voltage === null ? null : `${voltage.toFixed(1)} V`],
  ].filter(([, value]) => value != null);
  const missing = permissions ? CHECKS.filter(([key]) => !permissions[key]).map(([, name]) => name) : [];
  const remembered = settings.lastDeviceTransport !== null && settings.lastDeviceTransport !== 'simulator'
    ? settings.lastDeviceName : null;

  return (
    <HubRow icon={<MotorcycleIcon size={26} color={colors.textSecondary} strokeWidth={1.5} />} title="Bike connection"
      status={status} color={color} open={open} onPress={onToggle}>
      <Rows>
        {(obdDevice || connected) && <View style={styles.block}>
          {obdDevice && <Text style={styles.body}>{`${obdDevice.name} · ${TRANSPORTS[obdDevice.transport]}`}</Text>}
          {connected && details.map(([name, value]) => (
            <View style={styles.detail} key={name}>
              <Text style={styles.body}>{name}</Text>
              <Text selectable style={styles.readout}>{value}</Text>
            </View>
          ))}
          {connected && (
            <ActionButton label="Disconnect" onPress={() => void disconnect()} disabled={busy || (demo && rideActive)}
              busy={pending === 'disconnect'} />
          )}
        </View>}

        <ToggleRow label="Auto-connect" value={settings.autoReconnect}
          detail={settings.autoReconnect
            ? autoConnectStatus ?? (remembered ? `Reconnects to ${remembered} when the ignition turns on` : 'Connect an adapter once and it is remembered')
            : 'Off. Connect here before each ride.'}
          detailColor={settings.autoReconnect && autoConnectStatus ? colors.accent : undefined}
          onChange={autoReconnect => saveSettings(updateSettings, { autoReconnect })} />

        {!connected && (
          <View style={styles.block}>
            <View style={styles.listHeader}>
              <Text style={styles.kicker}>Paired adapters</Text>
              <Text accessibilityRole="button" style={[styles.link, (!isAvailable || busy) && styles.dim]}
                onPress={!isAvailable || busy || refreshing ? undefined : () => void refresh(true)}>
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </Text>
            </View>
            {paired.length ? (
              <View><DeviceList devices={paired} busy={busy} pending={pending} onSelect={device => void connect(device)} /></View>
            ) : (
              <Text style={styles.body}>
                {isAvailable ? 'None yet. Pair a Classic adapter in Android settings, or scan for BLE.'
                  : 'Bluetooth needs the Android build. The bike simulator in settings works anywhere.'}
              </Text>
            )}
            {nearby !== null && (
              <View>
                <Text style={styles.kicker}>{scanning ? 'Searching nearby…' : 'Nearby'}</Text>
                {!scanning && !nearby.length && (
                  <Text style={styles.body}>Nothing found. Check that the adapter has power and scan again.</Text>
                )}
                <DeviceList devices={nearby} busy={busy} pending={pending} onSelect={device => void connect(device)} />
              </View>
            )}
            <ActionButton label={scanning ? 'Stop scan' : 'Scan for adapters'} variant={scanning ? 'secondary' : 'primary'}
              onPress={() => void toggleScan()} disabled={!isAvailable || busy} busy={stopping} />
          </View>
        )}

        {isAvailable && permissions && (
          <SettingRow label="Android permissions"
            detail={missing.length ? `Off: ${missing.join(', ')}` : 'All allowed'}
            detailColor={missing.length ? colors.warning : colors.green}>
            {missing.length > 0 && (
              <ActionButton label="Allow" onPress={() => void request()} busy={requesting} disabled={busy || scanning} />
            )}
          </SettingRow>
        )}
        <Disclosure label="6-pin OBD-II hookup guide"><Steps steps={HOOKUP} /></Disclosure>
      </Rows>
    </HubRow>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  dim: { opacity: 0.4 },
  block: { gap: spacing.md, paddingVertical: spacing.lg },
  body,
  detail: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.lg },
  readout: { ...numeral, flex: 1, textAlign: 'right', fontSize: 13 },
  listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kicker: label,
  link: { color: colors.accentBright, fontSize: 13, fontFamily: fonts.medium, paddingVertical: spacing.sm },
});
