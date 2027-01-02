import React, { memo } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { MotorcycleIcon } from '@/components/icons/DiceyIcons';
import { GpsLockStatus, useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import { BluetoothDeviceInfo, ObdConnectionState } from '@/types';
import { PulseDot } from './PulseDot';
import { formatNumber, isObdBusy, tapHaptic } from './shared';

/** Beyond this the route wanders off the road. */
const WEAK_GPS_M = 25;

interface LinkState {
  /** Emerald when it works, orange when it needs the rider, slate while it is simply off. */
  color: string;
  /** Full status for screen readers. */
  status: string;
}

function describeBike(
  state: ObdConnectionState,
  device: BluetoothDeviceInfo | null,
  autoStatus: string | null
): LinkState {
  if (state === 'connected') {
    return device?.transport === 'simulator'
      ? { color: colors.textSecondary, status: 'Demo, simulated telemetry' }
      : { color: colors.accent, status: 'Bike connected' };
  }
  if (isObdBusy(state)) return { color: colors.accentBright, status: 'Connecting to bike' };
  if (autoStatus !== null && /permission/i.test(autoStatus)) {
    return { color: colors.warning, status: 'Bluetooth permission needed' };
  }
  if (autoStatus !== null && /for bluetooth/i.test(autoStatus)) {
    return { color: colors.warning, status: 'Bluetooth is off' };
  }
  return { color: colors.textMuted, status: autoStatus !== null ? 'Waiting for bike' : 'Bike not connected' };
}

function describeGps(status: GpsLockStatus, accuracyM: number | null): LinkState {
  switch (status) {
    case 'locked':
      return accuracyM !== null && accuracyM > WEAK_GPS_M
        ? { color: colors.warning, status: `GPS weak, ±${Math.round(accuracyM)} metres` }
        : { color: colors.accent, status: 'GPS locked' };
    case 'simulated':
      return { color: colors.textSecondary, status: 'GPS simulated' };
    case 'searching':
      return { color: colors.textMuted, status: 'GPS searching' };
    case 'denied':
      return { color: colors.warning, status: 'Location permission denied' };
    case 'idle':
      return { color: colors.textMuted, status: 'GPS off' };
  }
}

const LinkIcon = memo(function LinkIcon({ icon, link, hint, onPress }: {
  icon: 'bike' | 'watch' | 'gps';
  link: LinkState;
  hint?: string;
  onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} hitSlop={{ top: 10, bottom: 10 }}
      accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={link.status} accessibilityHint={hint}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
      {icon === 'bike' ? <MotorcycleIcon size={19} color={colors.textSecondary} strokeWidth={1.5} />
        : <Ionicons name={icon === 'watch' ? 'watch-outline' : 'location-outline'} size={17} color={colors.textSecondary} />}
      <View style={[styles.dot, { backgroundColor: link.color }]} />
    </Pressable>
  );
});

/**
 * One quiet row: what the recorder is doing on the left, three link icons on the right. The icons
 * open their settings only while no ride is running, so nothing up here can distract on the road.
 */
export const LiveStatusBar: React.FC<{
  /** Replaces the bike name when this recording lacks something. */
  note?: string | null;
}> = ({ note = null }) => {
  const router = useRouter();
  const {
    settings, recorderState, obdState, obdDevice, autoConnectActive, autoConnectStatus, gpsStatus, gpsSample,
    watchState, heartRateBpm, requestLocationPermission,
  } = useAppState();
  const idle = recorderState === 'idle';
  const bike = describeBike(obdState, obdDevice, autoConnectActive ? autoConnectStatus : null);
  const gps = describeGps(gpsStatus, gpsSample?.accuracyM ?? null);
  const watch: LinkState = watchState === 'connected'
    ? { color: colors.accent, status: `Watch connected, heart rate ${formatNumber(heartRateBpm)}` }
    : { color: colors.textMuted, status: 'Watch not connected' };

  /** `at` makes every tap a new request, so Garage opens the section even when it is already shown. */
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
  const gpsReady = gpsStatus === 'locked' || gpsStatus === 'simulated';

  return (
    <View style={styles.bar}>
      <View style={styles.state} accessible accessibilityLiveRegion="polite">
        {recorderState === 'recording' ? <PulseDot color={colors.red} size={7} />
          : recorderState === 'paused' ? <Ionicons name="pause" size={12} color={colors.paused} />
            : null}
        {!idle && (
          <Text style={[styles.mode, recorderState === 'paused' && styles.pausedMode]} maxFontSizeMultiplier={1.15}>
            {recorderState === 'recording' ? 'REC' : 'PAUSED'}
          </Text>
        )}
        <Text style={styles.bike} numberOfLines={1} maxFontSizeMultiplier={1.15}>
          {note ?? settings.bikeProfile.name}
        </Text>
      </View>
      <LinkIcon icon="bike" link={bike} hint="Opens the bike connection in Garage"
        onPress={idle ? () => openGarage('bike') : undefined} />
      <LinkIcon icon="watch" link={watch} hint="Opens the watch setup in Garage"
        onPress={idle ? () => openGarage('watch') : undefined} />
      <LinkIcon icon="gps" link={gps} hint={gpsReady ? undefined : 'Requests location access'}
        onPress={idle && !gpsReady ? () => void enableGps() : undefined} />
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', height: 40 },
  state: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: spacing.md },
  mode: { color: colors.text, fontFamily: fonts.semibold, fontSize: 13, letterSpacing: 0.9 },
  pausedMode: { color: colors.textSecondary },
  bike: { flexShrink: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 13 },
  link: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute', right: 3, bottom: 5, width: 6, height: 6, borderRadius: 3,
    borderWidth: 1, borderColor: colors.bg,
  },
  pressed: { opacity: 0.6 },
});
