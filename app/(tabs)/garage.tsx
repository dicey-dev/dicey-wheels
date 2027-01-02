import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AdvancedSection } from '@/components/garage/AdvancedSection';
import { bikeHealth } from '@/components/garage/bikeHealth';
import { BikeHero, type HeroCell } from '@/components/garage/BikeHero';
import { CalibrationSection } from '@/components/garage/CalibrationSection';
import { ConnectionSection } from '@/components/garage/ConnectionSection';
import { HubRow } from '@/components/garage/HubRow';
import { MapAndHeartSection, PreferencesSection } from '@/components/garage/PreferencesSection';
import { RideAutomationSection } from '@/components/garage/RideAutomationSection';
import { SettingsSheet } from '@/components/garage/SettingsSheet';
import { Section } from '@/components/garage/ui';
import { WatchSection } from '@/components/garage/WatchSection';
import { TelemetryPulseIcon } from '@/components/icons/DiceyIcons';
import { BATTERY_WARNING_V } from '@/components/live/rideAlerts';
import { tapHaptic } from '@/components/live/shared';
import { useFloatingHud } from '@/components/live/useFloatingHud';
import { convertDistance, distanceUnitLabel } from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { fonts, screenTitle } from '@/theme/typography';
import appJson from '../../app.json';

type HubSection = 'bike' | 'watch';

const openDiagnostics = () => router.push('/diagnostics');

export default function GarageScreen() {
  const app = useAppState();
  const hud = useFloatingHud();
  const { section, at } = useLocalSearchParams<{ section?: HubSection; at?: string }>();
  const [open, setOpen] = useState<HubSection | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const hubY = useRef(0);
  const { settings, updateSettings, obdSnapshot, ecuInfo, requestBluetoothPermissions, obdState } = app;
  const units = settings.unitSystem;
  const connected = obdState === 'connected';
  const rideActive = app.recorderState !== 'idle';

  // A status icon elsewhere asked for one of the rows: unfold it and bring it up.
  useEffect(() => {
    if (section !== 'bike' && section !== 'watch') return;
    setSettingsOpen(false);
    setOpen(section);
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ y: hubY.current - spacing.lg, animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [section, at]);

  const toggleBike = useCallback(() => setOpen((current) => (current === 'bike' ? null : 'bike')), []);
  const toggleWatch = useCallback(() => setOpen((current) => (current === 'watch' ? null : 'watch')), []);

  const voltage = connected ? obdSnapshot.batteryVoltage ?? ecuInfo?.batteryVoltage ?? null : null;
  const voltageText = voltage === null ? null : voltage.toFixed(1);
  const faults = connected && ecuInfo ? ecuInfo.dtcCount : null;
  const health = bikeHealth({
    state: obdState, faults, milOn: ecuInfo?.milOn ?? false, batteryVoltage: voltage, coolantTempC: obdSnapshot.coolantTempC,
  });
  const lastRide = app.rides.find((ride) => ride.endedAt !== null && !ride.isSample && !ride.isDemo);
  const lastKm = lastRide?.stats.distanceKm ?? null;
  const lastId = lastRide?.id;
  // Live telemetry updates this screen several times a second; the hero redraws only when its numbers change.
  const cells = useMemo<HeroCell[]>(() => [
    { label: 'Battery', value: voltageText, unit: 'V', warning: voltageText !== null && Number(voltageText) < BATTERY_WARNING_V },
    { label: 'Faults', value: faults === null ? null : String(faults), warning: !!faults, onPress: openDiagnostics },
    {
      label: 'Last ride', value: lastKm === null ? null : convertDistance(lastKm, units).toFixed(lastKm < 100 ? 1 : 0),
      unit: distanceUnitLabel(units), onPress: lastId ? () => router.push(`/ride/${lastId}`) : undefined,
    },
  ], [voltageText, faults, lastKm, lastId, units]);

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.titleRow}>
          <Text accessibilityRole="header" style={styles.heading}>Garage</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" style={styles.gear}
            onPress={() => { tapHaptic(); setSettingsOpen(true); }}>
            <Ionicons name="settings-outline" size={23} color={colors.textSecondary} />
          </Pressable>
        </View>

        <BikeHero name={settings.bikeProfile.name} healthText={health.text} tone={health.tone} live={connected}
          simulated={connected && app.obdDevice?.transport === 'simulator'} cells={cells}
          onPressHealth={health.tone !== 'warning' ? undefined : obdState === 'error' ? toggleBike : openDiagnostics} />

        <View onLayout={(event: LayoutChangeEvent) => { hubY.current = event.nativeEvent.layout.y; }}>
          <Section>
            <ConnectionSection settings={settings} updateSettings={updateSettings}
              obdState={obdState} obdDevice={app.obdDevice} ecuInfo={ecuInfo}
              autoConnectStatus={app.autoConnectActive ? app.autoConnectStatus : null} voltage={voltage}
              requestBluetoothPermissions={requestBluetoothPermissions} connectDevice={app.connectDevice}
              disconnectObd={app.disconnectObd} rideActive={rideActive} open={open === 'bike'} onToggle={toggleBike} />
            <WatchSection settings={settings} updateSettings={updateSettings}
              watchState={app.watchState} discoveredWatches={app.discoveredWatches}
              requestBluetoothPermissions={requestBluetoothPermissions}
              scanWatches={app.scanWatches} stopWatchScan={app.stopWatchScan}
              connectWatch={app.connectWatch} disconnectWatch={app.disconnectWatch}
              open={open === 'watch'} onToggle={toggleWatch} />
            <HubRow icon={<TelemetryPulseIcon size={24} color={colors.textSecondary} />} title="Diagnostics"
              status={faults ? `${faults} fault ${faults === 1 ? 'code' : 'codes'}` : 'Fault codes, live PIDs, terminal'}
              color={faults ? colors.warning : connected ? colors.accent : colors.textMuted} onPress={openDiagnostics} />
          </Section>
        </View>
      </ScrollView>

      <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)}>
        <PreferencesSection settings={settings} updateSettings={updateSettings} />
        <RideAutomationSection settings={settings} updateSettings={updateSettings}
          overlaySupported={app.overlaySupported} overlayPermissionGranted={app.overlayPermissionGranted}
          hudVisible={hud.visible} toggleHud={hud.toggle} requestOverlayPermission={app.requestOverlayPermission} />
        <MapAndHeartSection settings={settings} updateSettings={updateSettings} />
        <CalibrationSection calibration={settings.calibration} updateSettings={updateSettings} />
        <AdvancedSection settings={settings} obdState={obdState} obdDevice={app.obdDevice}
          connectSimulator={app.connectSimulator} disconnectObd={app.disconnectObd} rideActive={rideActive} />
        <Text style={styles.footer}>Dicey Wheels · v{appJson.expo.version}</Text>
      </SettingsSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm,
    gap: spacing.md, paddingBottom: spacing.xxxl,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: screenTitle,
  gear: { width: 48, height: 48, marginRight: -12, alignItems: 'center', justifyContent: 'center' },
  footer: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 12, textAlign: 'center', paddingTop: spacing.sm },
});
