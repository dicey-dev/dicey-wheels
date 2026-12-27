import { memo, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ActionButton, errorText } from '@/components/live/shared';
import { RiderCard } from '@/components/live/RiderCard';
import type { AppContextValue } from '@/state/AppContext';
import { spacing } from '@/theme/colors';
import { body, label } from '@/theme/typography';
import type { WatchDeviceInfo } from '@/types';
import { DeviceRow } from './DeviceRow';
import { saveSettings, Section, ToggleRow } from './ui';

function isWatch(device: WatchDeviceInfo) {
  return /galaxy watch|watch|wear/i.test(device.name);
}

export const WatchSection = memo(function WatchSection({
  settings, updateSettings, watchState, discoveredWatches, requestBluetoothPermissions,
  scanWatches, stopWatchScan, connectWatch, disconnectWatch,
}: Pick<AppContextValue,
  'settings' | 'updateSettings' | 'watchState' | 'discoveredWatches' | 'requestBluetoothPermissions' |
  'scanWatches' | 'stopWatchScan' | 'connectWatch' | 'disconnectWatch'
>) {
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const connected = watchState === 'connected';
  const scanning = searching || watchState === 'scanning';
  const busy = pending !== null || watchState === 'connecting';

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
    <Section title="Galaxy Watch 7 & Wear OS">
      {connected ? (
        <View style={styles.connected}>
          <RiderCard inset />
          <ActionButton label="Disconnect watch" busy={pending === 'disconnect'} disabled={busy}
            onPress={() => void disconnect()} />
        </View>
      ) : (
        <View style={styles.finder}>
          <Text style={styles.hint}>
            {watchState === 'connecting' ? 'Connecting to your watch…'
              : watchState === 'error' ? 'The watch link dropped. Wake the watch and scan again.'
              : 'Adds live heart rate, training zone and calories to your rides.'}
          </Text>
          {(scanning || discoveredWatches.length > 0) && (
            <View>
              <Text style={styles.kicker}>{scanning ? 'Searching…' : 'Nearby'}</Text>
              {discoveredWatches.map(device => (
                <DeviceRow key={device.id} name={device.name || device.address} likely={isWatch(device)}
                  detail={`${device.address}${device.rssi != null ? ` · ${device.rssi} dBm` : ''}`}
                  busy={busy} connecting={pending === device.id} onPress={() => void connect(device)} />
              ))}
            </View>
          )}
          {searched && !scanning && discoveredWatches.length === 0 && (
            <Text style={styles.hint}>No watches found. Keep the watch awake, close by and with Bluetooth on.</Text>
          )}
          <ActionButton label={scanning ? 'Stop scan' : 'Scan BLE watches'} busy={busy}
            onPress={() => scanning ? void stopWatchScan().catch(() => {}) : void scan()} />
        </View>
      )}
      <ToggleRow label="Mirror live cockpit & wrist controls"
        detail="Speed and gear on your wrist, with pause, stop and highlight"
        value={settings.watchMirrorEnabled}
        onChange={watchMirrorEnabled => saveSettings(updateSettings, { watchMirrorEnabled })} />
      <ToggleRow label="Auto-connect watch"
        detail={settings.lastWatchName ? `Looks for ${settings.lastWatchName}` : 'Remembers the last watch you paired'}
        value={settings.autoConnectWatch}
        onChange={autoConnectWatch => saveSettings(updateSettings, { autoConnectWatch })} />
    </Section>
  );
});

const styles = StyleSheet.create({
  connected: { gap: spacing.lg, paddingVertical: spacing.lg },
  finder: { gap: spacing.md, paddingVertical: spacing.lg },
  hint: body,
  kicker: label,
});
