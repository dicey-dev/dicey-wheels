import React from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { GpsLockStatus, useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { BluetoothDeviceInfo, ObdConnectionState } from '@/types';
import { formatNumber, IconName, isObdBusy, tapHaptic } from './shared';

/** Beyond this the route wanders off the road. */
const WEAK_GPS_M = 25;

interface PillState {
  /** What fits on the pill. */
  text: string;
  color: string;
  /** Full status for screen readers. */
  status: string;
  busy?: boolean;
  /** Filled dot when the link works, a ring when it does not. */
  live?: boolean;
}

function describeBike(
  state: ObdConnectionState,
  device: BluetoothDeviceInfo | null,
  autoStatus: string | null
): PillState {
  if (state === 'connected') {
    return device?.transport === 'simulator'
      ? { text: 'DEMO', color: colors.purple, status: 'Demo, simulated telemetry', live: true }
      : { text: 'Bike', color: colors.green, status: 'Bike connected', live: true };
  }
  if (isObdBusy(state)) {
    return { text: 'Bike', color: colors.cyan, status: 'Connecting to bike', busy: true };
  }
  if (autoStatus !== null && /permission/i.test(autoStatus)) {
    return { text: 'Allow BT', color: colors.red, status: 'Bluetooth permission needed' };
  }
  if (autoStatus !== null && /for bluetooth/i.test(autoStatus)) {
    return { text: 'BT off', color: colors.amber, status: 'Bluetooth is off' };
  }
  return {
    text: 'No bike',
    color: colors.textMuted,
    status: autoStatus !== null ? 'Waiting for bike' : 'Bike not connected',
  };
}

function describeGps(status: GpsLockStatus, accuracyM: number | null): PillState {
  switch (status) {
    case 'locked':
      return accuracyM !== null && accuracyM > WEAK_GPS_M
        ? { text: 'Weak GPS', color: colors.amber, status: `GPS weak, ±${Math.round(accuracyM)} metres`, live: true }
        : { text: 'GPS', color: colors.green, status: 'GPS locked', live: true };
    case 'simulated':
      return { text: 'GPS', color: colors.purple, status: 'GPS simulated', live: true };
    case 'searching':
      return { text: 'GPS…', color: colors.textMuted, status: 'GPS searching' };
    case 'denied':
      return { text: 'No GPS', color: colors.red, status: 'Location permission denied' };
    case 'idle':
      return { text: 'GPS off', color: colors.textMuted, status: 'GPS off' };
  }
}

const Pill: React.FC<
  PillState & { icon?: IconName; hint?: string; onPress?: () => void }
> = ({ icon, color, text, status, busy, live, hint, onPress }) => (
  <Pressable
    onPress={onPress}
    disabled={!onPress}
    hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
    accessibilityRole={onPress ? 'button' : 'text'}
    accessibilityLabel={status}
    accessibilityHint={hint}
    style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
  >
    {busy ? (
      <ActivityIndicator size={10} color={color} />
    ) : icon ? (
      <Ionicons name={icon} size={14} color={color} />
    ) : (
      <View style={[styles.dot, { borderColor: color }, live && { backgroundColor: color }]} />
    )}
    {text ? (
      <Text style={styles.pillText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {text}
      </Text>
    ) : null}
  </Pressable>
);

/** One slim row of link status, each pill tappable. Children sit at the trailing edge. */
export const LiveStatusBar: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const router = useRouter();
  const {
    obdState,
    obdDevice,
    autoConnectActive,
    autoConnectStatus,
    gpsStatus,
    gpsSample,
    watchState,
    heartRateBpm,
    requestLocationPermission,
  } = useAppState();
  const bike = describeBike(obdState, obdDevice, autoConnectActive ? autoConnectStatus : null);
  const gps = describeGps(gpsStatus, gpsSample?.accuracyM ?? null);
  const watch = watchState === 'connected';

  /** `at` makes every tap a new request, so Garage scrolls even when it already shows a section. */
  const openGarage = (section: 'bike' | 'watch') =>
    router.navigate({ pathname: '/garage', params: { section, at: String(Date.now()) } });

  const enableGps = async () => {
    tapHaptic();
    if (await requestLocationPermission()) return;
    Alert.alert(
      'GPS is not available',
      'Allow precise location for Dicey Wheels and make sure location is switched on.',
      [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open settings', onPress: () => void Linking.openSettings().catch(() => {}) },
      ]
    );
  };

  return (
    <View style={styles.bar}>
      <Pill {...bike} hint="Opens the bike connection in Garage" onPress={() => openGarage('bike')} />
      <Pill
        {...gps}
        hint={gps.live ? undefined : 'Requests location access'}
        onPress={gps.live ? undefined : () => void enableGps()}
      />
      <Pill
        icon={watch ? 'heart' : 'heart-outline'}
        color={watch ? colors.hr : colors.textMuted}
        text={watch ? formatNumber(heartRateBpm) : ''}
        status={
          watch ? `Watch connected, heart rate ${formatNumber(heartRateBpm)}` : 'Watch not connected'
        }
        hint="Opens the watch setup in Garage"
        onPress={() => openGarage('watch')}
      />
      <View style={styles.trailing}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
  trailing: { marginLeft: 'auto', flexDirection: 'row', gap: spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 11,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pillText: { color: colors.text, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  dot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2 },
  pressed: { opacity: 0.7 },
});
