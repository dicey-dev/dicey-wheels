import { memo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ActionButton, errorText } from '@/components/live/shared';
import { convertSpeed, speedUnitLabel } from '@/config/bikeProfile';
import type { AppContextValue } from '@/state/AppContext';
import { spacing } from '@/theme/colors';
import { body } from '@/theme/typography';
import { ChoiceRow, saveSettings, Section, ToggleRow } from './ui';

const PAUSE_SPEEDS_KMH = [2, 3, 5];
const PAUSE_DELAYS_SEC = [5, 8, 12];

/** Keeps a value saved by another version selectable instead of showing nothing selected. */
function choices(presets: number[], current: number, text: (value: number) => string) {
  const values = presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
  return values.map(value => ({ value: String(value), label: text(value) }));
}

export const RideAutomationSection = memo(function RideAutomationSection({
  settings, updateSettings, overlaySupported, overlayPermissionGranted, overlayVisible,
  toggleOverlay, requestOverlayPermission,
}: Pick<AppContextValue,
  'settings' | 'updateSettings' | 'overlaySupported' | 'overlayPermissionGranted' | 'overlayVisible' |
  'toggleOverlay' | 'requestOverlayPermission'
>) {
  const units = settings.unitSystem;
  const run = async (task: () => Promise<unknown>) => {
    try {
      await task();
    } catch (error) {
      Alert.alert('Floating HUD is not available', errorText(error));
    }
  };
  const needsPermission = overlaySupported && !overlayPermissionGranted;
  return (
    <Section title="Floating HUD & automation">
      <ToggleRow label="Floating telemetry widget"
        detail={overlaySupported ? 'Speed, gear and revs on top of any navigation app'
          : 'Needs the Android build of Dicey Wheels'}
        value={overlayVisible} disabled={!overlaySupported || needsPermission}
        onChange={() => void run(toggleOverlay)} />
      {needsPermission && (
        <View style={styles.permission}>
          <Text style={styles.body}>
            Android asks once before an app may draw over others. Find Dicey Wheels in the list and switch it on.
          </Text>
          <ActionButton label="Allow draw over apps" variant="primary"
            onPress={() => void run(requestOverlayPermission)} />
        </View>
      )}
      <ToggleRow label="Auto-pause & auto-resume"
        detail="Stops the clock at lights and restarts it when you roll"
        value={settings.autoPauseEnabled}
        onChange={autoPauseEnabled => saveSettings(updateSettings, { autoPauseEnabled })} />
      {settings.autoPauseEnabled && (
        <ChoiceRow label="Pause below" value={String(settings.autoPauseSpeedKmh)}
          options={choices(PAUSE_SPEEDS_KMH, settings.autoPauseSpeedKmh,
            kmh => `${Math.round(convertSpeed(kmh, units))} ${speedUnitLabel(units)}`)}
          onChange={value => saveSettings(updateSettings, { autoPauseSpeedKmh: Number(value) })} />
      )}
      {settings.autoPauseEnabled && (
        <ChoiceRow label="After standing still for" value={String(settings.autoPauseDelaySec)}
          options={choices(PAUSE_DELAYS_SEC, settings.autoPauseDelaySec, seconds => `${seconds}s`)}
          onChange={value => saveSettings(updateSettings, { autoPauseDelaySec: Number(value) })} />
      )}
    </Section>
  );
});

const styles = StyleSheet.create({
  permission: { gap: spacing.md, paddingVertical: spacing.lg },
  body,
});
