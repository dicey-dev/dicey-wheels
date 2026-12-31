import { memo, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionButton, errorText } from '@/components/live/shared';
import { RiderCard } from '@/components/live/RiderCard';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, label, numeral } from '@/theme/typography';
import type { WatchDeviceInfo } from '@/types';
import { DeviceRow } from './DeviceRow';
import { saveSettings, Section, ToggleRow } from './ui';

const GUIDE = [
  'Open Dicey Watch on your Galaxy Watch and tap START LIVE.',
  'Tap Scan watches below, then pick your watch.',
  'Ride. You can go back to your watch face; the broadcast keeps running.',
];

function isWatch(device: WatchDeviceInfo) {
  return device.companion || /dicey|watch|wear|heart|hr|band|strap|pulse/i.test(device.name);
}

/** Shown only once Dicey Watch is listening, so the rider knows the wrist controls will work. */
function CompanionBadge() {
  const { watchDevice, heartRateBpm, watchBatteryPct } = useAppState();
  if (!watchDevice?.companion) return null;
  const ready = watchDevice.companionReady === true;
  const heart = heartRateBpm === null ? '—' : String(Math.round(heartRateBpm));
  const battery = watchBatteryPct === null ? '—' : `${Math.round(watchBatteryPct)}%`;
  return (
    <View style={[styles.badge, ready && styles.badgeReady]} accessible
      accessibilityLabel={`Dicey Watch ${ready ? 'ready' : 'connecting'}. Heart rate ${heart}. Battery ${battery}.`}>
      <Ionicons name="watch-outline" size={22} color={ready ? colors.accent : colors.textMuted} />
      <View style={styles.flex}>
        <Text style={styles.status}>{ready ? 'Dicey Watch ready' : 'Setting up Dicey Watch…'}</Text>
        <Text style={styles.note}>
          {ready ? 'Speed, RPM and ride controls are on your wrist.' : 'Heart rate is already live.'}
        </Text>
      </View>
      <View style={styles.badgeReadings}>
        <View style={styles.badgeHeartRow}>
          <Ionicons name="heart" size={14} color={heartRateBpm === null ? colors.textMuted : colors.hr} />
          <Text style={[styles.badgeHeart, heartRateBpm === null && styles.missing]}>{heart}</Text>
        </View>
        <Text style={styles.badgeBattery}>{battery}</Text>
      </View>
    </View>
  );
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
    <Section title="Smartwatch & HR">
      {connected ? (
        <View style={styles.connected}>
          <CompanionBadge />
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
                  ? 'Check that Dicey Watch is still live, then scan again.'
                  : 'Live heart rate, speed and ride controls on your wrist.'}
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
              Heart-rate straps and other watch apps that broadcast over Bluetooth (0x180D) work too, for
              heart rate only.
            </Text>
          </View>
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
  missing: { color: colors.textMuted },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg,
  },
  badgeReady: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  badgeReadings: { alignItems: 'flex-end', gap: spacing.xs },
  badgeHeartRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  badgeHeart: { ...numeral, color: colors.hr, fontSize: 16 },
  badgeBattery: { ...numeral, color: colors.textSecondary, fontSize: 12 },
  kicker: label,
});
