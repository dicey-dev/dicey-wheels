import { memo, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionButton, errorText } from '@/components/live/shared';
import { RiderCard } from '@/components/live/RiderCard';
import type { AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, label, numeral } from '@/theme/typography';
import type { WatchDeviceInfo } from '@/types';
import { DeviceRow } from './DeviceRow';
import { saveSettings, Section, ToggleRow } from './ui';

const GUIDE = [
  'On the watch, open a Wear OS app that broadcasts heart rate over Bluetooth LE (service 0x180D), such as HR Broadcaster or Heart for Bluetooth.',
  'Start the broadcast and keep it running while you ride.',
  'Tap Scan watches below and pick your Galaxy Watch 7.',
];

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
    <Section title="Galaxy Watch 7">
      {connected ? (
        <View style={styles.connected}>
          <RiderCard />
          <ActionButton label="Disconnect watch" busy={pending === 'disconnect'} disabled={busy}
            onPress={() => void disconnect()} />
        </View>
      ) : (
        <View style={styles.finder}>
          <View style={styles.hero}>
            <Ionicons name="heart-outline" size={24} color={colors.textSecondary} />
            <View style={styles.flex}>
              <Text style={styles.status} accessibilityLiveRegion="polite">
                {watchState === 'connecting' ? 'Connecting to watch…'
                  : watchState === 'error' ? 'Heart-rate link dropped' : 'Heart rate not connected'}
              </Text>
              <Text style={styles.hint}>
                {watchState === 'error'
                  ? 'Check that the broadcaster is still running, then scan again.'
                  : 'The watch only streams heart rate while a broadcaster app is running on it.'}
              </Text>
            </View>
          </View>
          <View style={styles.guide}>
            {GUIDE.map((step, index) => (
              <View key={step} style={styles.step}>
                <Text style={styles.marker}>{index + 1}</Text>
                <Text style={[styles.hint, styles.flex]}>{step}</Text>
              </View>
            ))}
            <Text style={styles.note}>
              RR intervals appear when the broadcaster sends them. Many send BPM only.
            </Text>
          </View>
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
            <Text style={styles.hint}>
              No heart-rate broadcast found. Bluetooth pairing alone does not send heart rate; start the
              broadcaster on the watch and scan again.
            </Text>
          )}
          <ActionButton label={scanning ? 'Stop scan' : 'Scan watches'} busy={busy} variant={scanning ? 'secondary' : 'primary'}
            onPress={() => scanning ? void stopWatchScan().catch(() => {}) : void scan()} />
        </View>
      )}
      <ToggleRow label="Watch controls"
        detail="Live ride on your wrist with pause, highlight and stop. Works without heart rate."
        value={settings.watchMirrorEnabled}
        onChange={watchMirrorEnabled => saveSettings(updateSettings, { watchMirrorEnabled })} />
      <ToggleRow label="Auto-connect watch"
        detail={settings.lastWatchName ? `Looks for ${settings.lastWatchName}` : 'Remembers the last watch you connected'}
        value={settings.autoConnectWatch}
        onChange={autoConnectWatch => saveSettings(updateSettings, { autoConnectWatch })} />
    </Section>
  );
});

const styles = StyleSheet.create({
  connected: { gap: spacing.lg, paddingVertical: spacing.lg },
  finder: { gap: spacing.md, paddingVertical: spacing.lg },
  flex: { flex: 1 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  status: { color: colors.text, fontSize: 16, fontWeight: '700' },
  guide: {
    gap: spacing.md, padding: spacing.lg, borderRadius: radii.md, backgroundColor: colors.bg,
  },
  step: { flexDirection: 'row', gap: spacing.md },
  marker: { ...numeral, color: colors.accent, fontSize: 13, lineHeight: 19, width: 12 },
  note: { ...body, color: colors.textMuted, fontSize: 12 },
  hint: body,
  kicker: label,
});
