import React from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { GpsLockStatus, useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { BluetoothDeviceInfo, HeartRateZone, ObdConnectionState } from '@/types';
import { formatNumber, IconName, isObdBusy, tapHaptic } from './shared';

interface ChipState {
  color: string;
  text: string;
  busy?: boolean;
}

function describeObd(
  state: ObdConnectionState,
  device: BluetoothDeviceInfo | null,
  /** Set while auto-connect is looking for the last adapter. */
  autoStatus: string | null
): ChipState {
  if (state === 'connected') {
    return device?.transport === 'simulator'
      ? { color: colors.cyan, text: 'Simulator' }
      : { color: colors.green, text: 'Connected' };
  }
  if (autoStatus !== null) {
    if (isObdBusy(state)) return { color: colors.amber, text: 'Reconnecting…', busy: true };
    if (/permission/i.test(autoStatus)) return { color: colors.red, text: 'Allow Bluetooth' };
    if (/for bluetooth/i.test(autoStatus)) return { color: colors.amber, text: 'Bluetooth off' };
    return { color: colors.amber, text: 'Waiting for bike…' };
  }
  switch (state) {
    case 'scanning':
      return { color: colors.amber, text: 'Scanning…', busy: true };
    case 'connecting':
    case 'initializing':
      return { color: colors.amber, text: 'Connecting…', busy: true };
    case 'error':
      return { color: colors.red, text: 'Link lost' };
    case 'disconnected':
      return { color: colors.textMuted, text: 'Connect OBD' };
  }
}

function describeGps(status: GpsLockStatus, accuracyM: number | null): ChipState {
  switch (status) {
    case 'locked':
      return { color: colors.green, text: accuracyM === null ? 'GPS' : `±${Math.round(accuracyM)} m` };
    case 'simulated':
      return { color: colors.cyan, text: 'GPS sim' };
    case 'searching':
      return { color: colors.amber, text: 'GPS…' };
    case 'denied':
      return { color: colors.red, text: 'GPS denied' };
    case 'idle':
      return { color: colors.textMuted, text: 'GPS off' };
  }
}

const ZONE_COLORS: Record<HeartRateZone, string> = {
  1: colors.textSecondary,
  2: colors.cyan,
  3: colors.green,
  4: colors.amber,
  5: colors.red,
};

export function heartRateZoneColor(zone: HeartRateZone | null | undefined): string {
  return zone ? ZONE_COLORS[zone] : colors.textSecondary;
}

const Chip: React.FC<{
  icon?: IconName;
  color: string;
  text?: string;
  busy?: boolean;
  label: string;
  hint?: string;
  onPress?: () => void;
  shrink?: boolean;
}> = ({ icon, color, text, busy, label, hint, onPress, shrink }) => (
  <Pressable
    onPress={onPress}
    disabled={!onPress}
    hitSlop={{ top: 6, bottom: 6 }}
    accessibilityRole={onPress ? 'button' : 'text'}
    accessibilityLabel={label}
    accessibilityHint={hint}
    style={({ pressed }) => [styles.chip, shrink && styles.shrink, pressed && styles.pressed]}
  >
    {busy ? (
      <ActivityIndicator size={12} color={color} />
    ) : icon ? (
      <Ionicons name={icon} size={14} color={color} />
    ) : (
      <View style={[styles.dot, { backgroundColor: color }]} />
    )}
    {text ? (
      <Text style={styles.chipText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {text}
      </Text>
    ) : null}
  </Pressable>
);

/** Live wrist heart rate with its training zone; renders nothing without a connected watch. */
export const HeartRateChip: React.FC = () => {
  const { watchState, heartRateBpm, heartRateZone } = useAppState();
  if (watchState !== 'connected') return null;
  const bpm = formatNumber(heartRateBpm);
  const zone = heartRateZone ? ` · Z${heartRateZone}` : '';
  return (
    <Chip
      icon="heart"
      color={heartRateBpm === null ? colors.textMuted : heartRateZoneColor(heartRateZone)}
      text={`${bpm}${zone}`}
      label={`Heart rate ${bpm}${heartRateZone ? `, zone ${heartRateZone}` : ''}`}
    />
  );
};

/** One quiet line of link status. Children sit at the trailing edge. */
export const LiveStatusBar: React.FC<{ children?: React.ReactNode; showHeartRate?: boolean }> = ({
  children,
  showHeartRate = true,
}) => {
  const router = useRouter();
  const {
    obdState,
    obdDevice,
    autoConnectActive,
    autoConnectStatus,
    gpsStatus,
    gpsSample,
    watchState,
    requestLocationPermission,
  } = useAppState();
  const obd = describeObd(obdState, obdDevice, autoConnectActive ? autoConnectStatus : null);
  const gps = describeGps(gpsStatus, gpsSample?.accuracyM ?? null);
  const gpsLive = gpsStatus === 'locked' || gpsStatus === 'simulated';
  // Three labelled chips do not fit a phone; a healthy GPS only needs its colour.
  const compactGps = gpsLive && showHeartRate && watchState === 'connected';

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
      <Chip
        {...obd}
        shrink
        label={`OBD ${obd.text}`}
        hint="Opens the garage to manage the adapter"
        onPress={() => router.push('/garage')}
      />
      <Chip
        icon="navigate"
        color={gps.color}
        text={compactGps ? undefined : gps.text}
        label={`GPS ${gps.text}`}
        hint={gpsLive ? undefined : 'Requests location access'}
        onPress={gpsLive ? undefined : () => void enableGps()}
      />
      {showHeartRate && <HeartRateChip />}
      <View style={styles.trailing}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
  trailing: { marginLeft: 'auto', flexDirection: 'row', gap: spacing.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
  },
  shrink: { flexShrink: 1 },
  chipText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pressed: { opacity: 0.7 },
});
