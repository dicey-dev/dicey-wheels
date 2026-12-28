import { useCallback, useEffect, useRef } from 'react';
import { type LayoutChangeEvent, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdvancedSection } from '@/components/garage/AdvancedSection';
import { CalibrationSection } from '@/components/garage/CalibrationSection';
import { ConnectionSection } from '@/components/garage/ConnectionSection';
import { PreferencesSection } from '@/components/garage/PreferencesSection';
import { RideAutomationSection } from '@/components/garage/RideAutomationSection';
import { WatchSection } from '@/components/garage/WatchSection';
import { useFloatingHud } from '@/components/live/useFloatingHud';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { screenTitle } from '@/theme/typography';

type LinkedSection = 'bike' | 'watch';

/** Scrolls to the section a status pill asked for, once that section has been laid out. */
function useSectionLink() {
  const { section, at } = useLocalSearchParams<{ section?: LinkedSection; at?: string }>();
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef<Partial<Record<LinkedSection, number>>>({});
  const wanted = useRef<LinkedSection | null>(null);

  const settle = useCallback(() => {
    const y = wanted.current ? offsets.current[wanted.current] : undefined;
    if (y === undefined) return;
    // The first section sits under the screen title; keep the title in view.
    scroll.current?.scrollTo({ y: wanted.current === 'bike' ? 0 : y - spacing.lg, animated: true });
    wanted.current = null;
  }, []);

  useEffect(() => {
    if (section !== 'bike' && section !== 'watch') return;
    wanted.current = section;
    settle();
  }, [section, at, settle]);

  const track = (name: LinkedSection) => (event: LayoutChangeEvent) => {
    offsets.current[name] = event.nativeEvent.layout.y;
    settle();
  };
  return { scroll, track };
}

export default function GarageScreen() {
  const app = useAppState();
  const hud = useFloatingHud();
  const { scroll, track } = useSectionLink();
  const { settings, updateSettings, obdSnapshot, ecuInfo, requestBluetoothPermissions } = app;
  const rideActive = app.recorderState !== 'idle';

  // Live telemetry updates this screen several times a second. The sections are memoized on the
  // props below, so only what is visibly live redraws with it.
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.heading}>Garage</Text>
        <View onLayout={track('bike')}>
          <ConnectionSection settings={settings} updateSettings={updateSettings}
            obdState={app.obdState} obdDevice={app.obdDevice} ecuInfo={ecuInfo}
            autoConnectStatus={app.autoConnectActive ? app.autoConnectStatus : null}
            voltage={obdSnapshot.batteryVoltage ?? ecuInfo?.batteryVoltage ?? null}
            requestBluetoothPermissions={requestBluetoothPermissions} connectDevice={app.connectDevice}
            disconnectObd={app.disconnectObd} rideActive={rideActive} />
        </View>
        <View onLayout={track('watch')}>
          <WatchSection settings={settings} updateSettings={updateSettings}
            watchState={app.watchState} discoveredWatches={app.discoveredWatches}
            requestBluetoothPermissions={requestBluetoothPermissions}
            scanWatches={app.scanWatches} stopWatchScan={app.stopWatchScan}
            connectWatch={app.connectWatch} disconnectWatch={app.disconnectWatch} />
        </View>
        <RideAutomationSection settings={settings} updateSettings={updateSettings}
          overlaySupported={app.overlaySupported} overlayPermissionGranted={app.overlayPermissionGranted}
          hudVisible={hud.visible} toggleHud={hud.toggle} />
        <PreferencesSection settings={settings} updateSettings={updateSettings} />
        <View style={styles.folded}>
          <CalibrationSection calibration={settings.calibration} updateSettings={updateSettings} />
          <AdvancedSection settings={settings} obdState={app.obdState} obdDevice={app.obdDevice}
            connectSimulator={app.connectSimulator} disconnectObd={app.disconnectObd} rideActive={rideActive} />
        </View>
        <Text style={styles.footer}>Dicey Wheels · v0.3.1 Alpha</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg, gap: spacing.xxxl, paddingBottom: 32,
  },
  heading: screenTitle,
  folded: { gap: spacing.md },
  footer: { color: colors.textMuted, fontSize: 12, textAlign: 'center' },
});
