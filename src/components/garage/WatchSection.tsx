import { memo, type ReactNode, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionButton, errorText, formatNumber } from '@/components/live/shared';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body, label, numeral } from '@/theme/typography';
import type { WatchDeviceInfo } from '@/types';
import { DeviceRow } from './DeviceRow';
import { HubRow } from './HubRow';
import { Disclosure, Rows, saveSettings, Steps, ToggleRow } from './ui';

const GUIDE = [
  'Open Dicey Watch on your watch and tap START LIVE.',
  'Tap Scan watches, then pick your watch.',
  'Ride. You can go back to your watch face; the broadcast keeps running.',
];

function isWatch(device: WatchDeviceInfo) {
  return device.companion || /dicey|watch|wear|heart|hr|band|strap|pulse/i.test(device.name);
}

/** The row itself: everything about the watch that matters, live, on one line. */
function WatchRow({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  const { watchState, watchDevice, heartRateBpm, watchBatteryPct } = useAppState();
  const battery = watchBatteryPct === null ? null : `${Math.round(watchBatteryPct)}%`;
  const connected = watchState === 'connected';
  const status = connected
    ? [heartRateBpm === null ? 'Waiting for heart rate' : `${Math.round(heartRateBpm)} bpm`, battery, watchDevice?.name]
      .filter(Boolean).join(' · ')
    : watchState === 'connecting' ? 'Connecting…'
      : watchState === 'scanning' ? 'Searching…'
        : watchState === 'error' ? 'Link dropped' : 'Not connected';
  const live = connected && heartRateBpm !== null;
  return (
    <HubRow title="Smartwatch & HR" status={status} open={open} onPress={onToggle}
      icon={<Ionicons name="watch-outline" size={24} color={colors.textSecondary} />}
      color={live ? colors.hr : connected ? colors.accent : watchState === 'error' ? colors.warning : colors.textMuted}>
      {children}
    </HubRow>
  );
}

/** Live detail for the unfolded row. Mounted only while it is open. */
function WatchDetails() {
  const { watchDevice, heartRateZone, hrvRrMs, hasRrData } = useAppState();
  const details = [
    ['Ride controls', !watchDevice?.companion ? 'Heart rate only'
      : watchDevice.companionReady ? 'On your wrist' : 'Setting up…'],
    ['Heart-rate zone', heartRateZone === null ? '—' : `Zone ${heartRateZone} of 5`],
    ['Beat interval (RR)', hasRrData ? `${formatNumber(hrvRrMs)} ms` : 'Not sent by this watch'],
  ];
  return (
    <>
      {details.map(([name, value]) => (
        <View key={name} style={styles.detail}>
          <Text style={styles.hint}>{name}</Text>
          <Text style={styles.readout}>{value}</Text>
        </View>
      ))}
    </>
  );
}

export const WatchSection = memo(function WatchSection({
  settings, updateSettings, watchState, discoveredWatches, requestBluetoothPermissions,
  scanWatches, stopWatchScan, connectWatch, disconnectWatch, open, onToggle,
}: Pick<AppContextValue,
  'settings' | 'updateSettings' | 'watchState' | 'discoveredWatches' | 'requestBluetoothPermissions' |
  'scanWatches' | 'stopWatchScan' | 'connectWatch' | 'disconnectWatch'
> & { open: boolean; onToggle: () => void }) {
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const connected = watchState === 'connected';
  const scanning = searching || watchState === 'scanning';
  // Auto-connect works quietly in the background and must not lock the rider out of scanning.
  const busy = pending !== null;
  const nearby = [...discoveredWatches].sort((a, b) => Number(b.companion ?? false) - Number(a.companion ?? false));

  // Leaving the Garage should not keep the radio scanning.
  const stopOnExit = useRef<(() => void) | null>(null);
  stopOnExit.current = scanning ? () => void stopWatchScan().catch(() => {}) : null;
  useEffect(() => () => stopOnExit.current?.(), []);

  const scan = async () => {
    setSearching(true);
    try {
      if (!(await requestBluetoothPermissions())) {
        Alert.alert('Bluetooth permission needed', 'Allow Nearby devices and location to find your watch.');
        return;
      }
      await scanWatches();
      setSearched(true);
    } catch (error) {
      Alert.alert('Watch scan failed', errorText(error));
    } finally {
      setSearching(false);
    }
  };

  const connect = async (device: WatchDeviceInfo) => {
    setPending(device.id);
    try {
      if (scanning) await stopWatchScan();
      await connectWatch(device);
    } catch (error) {
      Alert.alert('Could not connect to the watch', errorText(error));
    } finally {
      setPending(null);
    }
  };

  const disconnect = async () => {
    setPending('disconnect');
    try {
      await disconnectWatch();
    } catch (error) {
      Alert.alert('Could not disconnect the watch', errorText(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <WatchRow open={open} onToggle={onToggle}>
      <Rows>
        {connected ? (
          <View style={styles.block}>
            <WatchDetails />
            <ActionButton label="Disconnect watch" busy={pending === 'disconnect'} disabled={busy}
              onPress={() => void disconnect()} />
          </View>
        ) : (
          <View style={styles.block}>
            <Text style={styles.hint}>
              {watchState === 'error' ? 'Check that Dicey Watch is still live, then scan again.'
                : 'Live heart rate, speed and ride controls on your wrist.'}
            </Text>
            {(scanning || discoveredWatches.length > 0) && (
              <View>
                <Text style={styles.kicker}>{scanning ? 'Searching…' : 'Nearby'}</Text>
                {nearby.map(device => (
                  <DeviceRow key={device.id} name={device.name || device.address} likely={isWatch(device)}
                    detail={`${device.companion ? 'Dicey Watch app' : device.address}${device.rssi != null ? ` · ${device.rssi} dBm` : ''}`}
                    busy={busy} connecting={pending === device.id} onPress={() => void connect(device)} />
                ))}
              </View>
            )}
            {searched && !scanning && discoveredWatches.length === 0 && (
              <Text style={styles.hint}>
                Nothing found. Pairing alone does not send heart rate: tap START LIVE in Dicey Watch, check
                that the watch says LIVE, then scan again.
              </Text>
            )}
            <ActionButton label={scanning ? 'Stop scan' : 'Scan watches'} busy={busy} variant={scanning ? 'secondary' : 'primary'}
              onPress={() => scanning ? void stopWatchScan().catch(() => {}) : void scan()} />
          </View>
        )}
        <ToggleRow label="Watch controls"
          detail="Ride notification with pause, highlight and stop, for watches without the Dicey Watch app."
          value={settings.watchMirrorEnabled}
          onChange={watchMirrorEnabled => saveSettings(updateSettings, { watchMirrorEnabled })} />
        <ToggleRow label="Auto-connect watch"
          detail={settings.lastWatchName ? `Looks for ${settings.lastWatchName}` : 'Remembers the last watch you connected'}
          value={settings.autoConnectWatch}
          onChange={autoConnectWatch => saveSettings(updateSettings, { autoConnectWatch })} />
        {!connected && (
          <Disclosure label="How to connect a watch">
            <Steps steps={GUIDE}
              note="Heart-rate straps and other watch apps that broadcast over Bluetooth (0x180D) work too, for heart rate only." />
          </Disclosure>
        )}
      </Rows>
    </WatchRow>
  );
});

const styles = StyleSheet.create({
  block: { gap: spacing.md, paddingBottom: spacing.lg },
  detail: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.lg },
  readout: { ...numeral, fontSize: 14 },
  hint: body,
  kicker: label,
});
