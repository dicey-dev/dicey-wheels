import { ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BikeSetup } from '@/components/garage/BikeSetup';
import { CalibrationSection } from '@/components/garage/CalibrationSection';
import { ConnectionSection } from '@/components/garage/ConnectionSection';
import { RideAutomationSection } from '@/components/garage/RideAutomationSection';
import { WatchSection } from '@/components/garage/WatchSection';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { screenTitle } from '@/theme/typography';

export default function GarageScreen() {
  const app = useAppState();
  const { settings, updateSettings, obdSnapshot, ecuInfo, requestBluetoothPermissions } = app;

  // Live telemetry updates this screen several times a second. The sections are memoized on the
  // props below, so only Calibration (which shows live speeds) redraws with it.
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.heading}>Garage</Text>
        <ConnectionSection settings={settings} updateSettings={updateSettings}
          obdState={app.obdState} obdDevice={app.obdDevice} ecuInfo={ecuInfo}
          autoConnectStatus={app.autoConnectActive ? app.autoConnectStatus : null}
          voltage={obdSnapshot.batteryVoltage ?? ecuInfo?.batteryVoltage ?? null}
          requestBluetoothPermissions={requestBluetoothPermissions} connectDevice={app.connectDevice}
          connectSimulator={app.connectSimulator} disconnectObd={app.disconnectObd} />
        <WatchSection settings={settings} updateSettings={updateSettings}
          watchState={app.watchState} discoveredWatches={app.discoveredWatches}
          requestBluetoothPermissions={requestBluetoothPermissions}
          scanWatches={app.scanWatches} stopWatchScan={app.stopWatchScan}
          connectWatch={app.connectWatch} disconnectWatch={app.disconnectWatch} />
        <RideAutomationSection settings={settings} updateSettings={updateSettings}
          overlaySupported={app.overlaySupported} overlayPermissionGranted={app.overlayPermissionGranted}
          overlayVisible={app.overlayVisible} toggleOverlay={app.toggleOverlay}
          requestOverlayPermission={app.requestOverlayPermission} />
        <CalibrationSection />
        <BikeSetup settings={settings} updateSettings={updateSettings} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: {
    width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg, gap: spacing.xxxl, paddingBottom: 48,
  },
  heading: screenTitle,
});
