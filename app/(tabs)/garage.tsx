import { memo, useCallback, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { isAvailable } from '@modules/obd-bluetooth';
import { BikeSetup } from '@/components/garage/BikeSetup';
import { HandshakeLog } from '@/components/garage/HandshakeLog';
import { obdManager } from '@/obd/obdManager';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import type { BluetoothDeviceInfo, ObdConnectionState, PermissionStatusReport } from '@/types';

const statusColors: Record<ObdConnectionState, string> = {
  connected: colors.green, disconnected: colors.textSecondary, error: colors.red,
  scanning: colors.cyan, connecting: colors.gold, initializing: colors.gold,
};
const transportLabels = { classic: 'CLASSIC SPP', ble: 'BLE GATT', simulator: 'SIMULATOR' };
const checks = [
  ['bluetoothEnabled', 'Bluetooth enabled'], ['bluetoothScan', 'BT scan'],
  ['bluetoothConnect', 'BT connect'], ['locationFine', 'Fine location'],
] as const;

function Action({ label, icon, onPress, loading, disabled, primary }: {
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  primary?: boolean;
}) {
  const color = primary ? colors.textInverse : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || loading, busy: loading }}
      onPress={onPress} disabled={disabled || loading}
      style={({ pressed }) => [styles.action, primary && styles.primary, (pressed || (disabled && !loading)) && styles.dim]}>
      {loading ? <ActivityIndicator color={color} /> : <Ionicons name={icon} size={20} color={color} />}
      <Text style={[styles.actionLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function isAdapter(device: BluetoothDeviceInfo) {
  return /elm\s*327|obd|vgate|veepeak|vlink|carista|icar/i.test(device.name);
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
  return (
    <>
      {devices.map(device => (
        <Pressable key={device.id} accessibilityRole="button" accessibilityHint="Connect to this adapter"
          disabled={busy} onPress={() => onSelect(device)}
          style={({ pressed }) => [styles.device, pressed && styles.dim]}>
          <Ionicons name={isAdapter(device) ? 'hardware-chip-outline' : 'bluetooth'} size={22}
            color={isAdapter(device) ? colors.accentBright : colors.textSecondary} />
          <View style={styles.flex}>
            <Text style={styles.deviceName}>{device.name || device.address}</Text>
            <Text style={styles.address}>{device.address}{device.rssi != null ? ` · ${device.rssi} dBm` : ''}</Text>
          </View>
          <Text style={styles.badge}>{device.transport.toUpperCase()}</Text>
          {pending === device.id ? <ActivityIndicator color={colors.accent} />
            : <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />}
        </Pressable>
      ))}
    </>
  );
}

type ConnectionProps = Pick<AppContextValue,
  'obdState' | 'obdDevice' | 'ecuInfo' | 'requestBluetoothPermissions' |
  'connectDevice' | 'connectSimulator' | 'disconnectObd'
> & { voltage: number | null };

const Connection = memo(function Connection({
  obdState, obdDevice, ecuInfo, voltage, requestBluetoothPermissions,
  connectDevice, connectSimulator, disconnectObd,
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

  const connect = async (device?: BluetoothDeviceInfo) => {
    setPending(device?.id ?? 'simulator');
    try {
      if (scanning) await obdManager.stopScan();
      if (device) await connectDevice(device);
      else await connectSimulator();
    } catch (error) {
      const hint = device ? 'Check the ignition, adapter power and Bluetooth pairing.' : 'Please try demo mode again.';
      Alert.alert('Could not connect', error instanceof Error ? `${hint}\n\n${error.message}` : hint);
    } finally {
      setPending(null);
      if (device) void refresh();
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

  const statusColor = statusColors[obdState];
  const details = [
    ['Protocol', ecuInfo?.protocol], ['VIN', ecuInfo?.vin],
    ['Discovered PIDs', ecuInfo?.supportedPids.length], ['Battery', voltage == null ? null : `${voltage.toFixed(2)} V`],
  ];
  return (
    <>
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={[styles.statusIcon, { borderColor: statusColor }]}>
            {changing || scanning ? <ActivityIndicator color={statusColor} />
              : <Ionicons name={obdDevice?.transport === 'simulator' ? 'play' : 'bluetooth'} color={statusColor} size={26} />}
          </View>
          <View style={styles.flex}>
            <Text style={[styles.status, { color: statusColor }]} accessibilityLiveRegion="polite">
              {obdState[0].toUpperCase() + obdState.slice(1)}
            </Text>
            <Text style={styles.deviceName}>
              {obdDevice?.name ?? (scanning ? 'Searching for adapters…' : 'No active adapter')}
            </Text>
          </View>
          {obdDevice && <Text style={styles.badge}>{transportLabels[obdDevice.transport]}</Text>}
        </View>
        <View style={styles.details}>
          {details.map(([key, value]) => (
            <View style={styles.row} key={key}>
              <Text style={styles.description}>{key}</Text>
              <Text selectable style={styles.readout}>{value ?? '—'}</Text>
            </View>
          ))}
        </View>
        {connected ? (
          <Action icon="power-outline" label="Disconnect" onPress={disconnect}
            disabled={busy} loading={pending === 'disconnect'} />
        ) : (
          <Action icon="play" label="Virtual Triumph Scrambler 400X (Demo Mode)" primary
            disabled={busy} loading={pending === 'simulator'} onPress={() => connect()} />
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.title}>Android permissions</Text>
        <View style={styles.card}>
          <View style={styles.checks}>
            {checks.map(([key, label]) => (
              <View key={key} style={styles.check}
                accessible accessibilityLabel={`${label}, ${permissions ? permissions[key] ? 'enabled' : 'off' : 'checking'}`}>
                <Ionicons size={19} name={permissions?.[key] ? 'checkmark-circle' : 'ellipse-outline'}
                  color={permissions?.[key] ? colors.green : colors.textMuted} />
                <Text style={styles.checkLabel}>{label}</Text>
              </View>
            ))}
          </View>
          {!isAvailable ? (
            <Text style={styles.description}>Bluetooth requires an Android development build. Demo mode works offline.</Text>
          ) : permissions?.bluetoothConnect && !permissions.bluetoothEnabled ? (
            <Text style={styles.description}>Turn on Bluetooth in Android settings to connect.</Text>
          ) : null}
          <Action label="Request Permissions" icon="shield-checkmark-outline" onPress={request}
            loading={requesting} disabled={!isAvailable || busy || scanning} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.title}>OBD-II Bluetooth adapters</Text>
        <View style={styles.card}>
          {connected && <Text style={styles.description}>Disconnect the active adapter to change devices.</Text>}
          <Action label="Refresh Paired" icon="refresh" onPress={() => refresh(true)}
            disabled={!isAvailable || busy} loading={refreshing} />
          <Text style={styles.kicker}>Paired · Classic</Text>
          {paired.length ? <DeviceList devices={paired} busy={busy || connected} pending={pending} onSelect={connect} />
            : <Text style={styles.description}>No paired Classic devices found.</Text>}
          <Action label={scanning ? 'Stop Scan' : 'Scan Nearby (Classic + BLE)'} icon={scanning ? 'stop' : 'radio'}
            onPress={toggleScan} primary disabled={!isAvailable || connected || busy} loading={stopping} />
          {nearby !== null && (
            <>
              <Text style={styles.kicker}>{scanning ? 'Scanning nearby…' : `Nearby · ${nearby.length}`}</Text>
              {!scanning && !nearby.length && <Text style={styles.description}>No devices found. Check adapter power and scan again.</Text>}
              <DeviceList devices={nearby} busy={busy || connected} pending={pending} onSelect={connect} />
            </>
          )}
        </View>
      </View>
    </>
  );
});

export default function GarageScreen() {
  const {
    settings, updateSettings, obdState, obdDevice, obdSnapshot, ecuInfo, requestBluetoothPermissions,
    connectDevice, connectSimulator, disconnectObd,
  } = useAppState();

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.heading}>Garage</Text>
        <Connection obdState={obdState} obdDevice={obdDevice} ecuInfo={ecuInfo}
          voltage={obdSnapshot.batteryVoltage ?? ecuInfo?.batteryVoltage ?? null}
          requestBluetoothPermissions={requestBluetoothPermissions} connectDevice={connectDevice}
          connectSimulator={connectSimulator} disconnectObd={disconnectObd} />
        <HandshakeLog />
        <BikeSetup settings={settings} updateSettings={updateSettings} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg, gap: spacing.xl, paddingBottom: 40,
  },
  flex: { flex: 1 },
  heading: { color: colors.text, fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  title: { fontSize: 19, color: colors.text, fontWeight: '800', letterSpacing: -0.4 },
  section: { gap: spacing.md },
  card: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: radii.lg, padding: spacing.lg, gap: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statusIcon: {
    backgroundColor: colors.bg, height: 48, width: 48, borderRadius: 24,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  status: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5, marginBottom: spacing.xs },
  deviceName: { fontSize: 14, color: colors.text, fontWeight: '600' },
  address: { color: colors.textSecondary, fontFamily: fontMono, fontSize: 11, marginTop: 4 },
  badge: {
    fontWeight: '800', fontSize: 10, color: colors.cyan, letterSpacing: 0.5,
    backgroundColor: colors.cyanMuted, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 5,
  },
  details: { gap: spacing.sm, backgroundColor: colors.bg, padding: spacing.md, borderRadius: radii.md },
  description: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  readout: {
    flex: 1, textAlign: 'right', fontSize: 13, fontFamily: fontMono, color: colors.text,
    fontWeight: '600', fontVariant: ['tabular-nums'],
  },
  action: {
    flexDirection: 'row', gap: spacing.sm, minHeight: 52, padding: spacing.md, borderRadius: radii.md,
    backgroundColor: colors.surfaceHighlight, alignItems: 'center', justifyContent: 'center',
  },
  actionLabel: { flexShrink: 1, textAlign: 'center', fontWeight: '800', fontSize: 15 },
  primary: { backgroundColor: colors.accent },
  dim: { opacity: 0.55 },
  checks: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
  check: { flexDirection: 'row', gap: 6, width: '50%', alignItems: 'center' },
  checkLabel: { color: colors.text, fontSize: 13, flex: 1 },
  device: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 58, paddingVertical: spacing.sm,
    borderTopWidth: 1, borderColor: colors.border,
  },
  kicker: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, color: colors.textSecondary },
});
