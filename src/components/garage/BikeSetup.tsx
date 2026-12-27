import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ScramblerIcon } from '@/components/icons/DiceyIcons';
import type { AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading, label, numeral } from '@/theme/typography';
import type { AppSettings, MapStyleId, UnitSystem } from '@/types';
import { ChoiceRow, Disclosure, saveSettings, Section, ToggleRow } from './ui';

const UNITS: ReadonlyArray<{ value: UnitSystem; label: string }> = [
  { value: 'metric', label: 'Metric' },
  { value: 'imperial', label: 'Imperial' },
];
const MAP_STYLES: ReadonlyArray<{ value: MapStyleId; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'streets', label: 'Streets' },
  { value: 'satellite', label: 'Satellite' },
  { value: 'terrain', label: 'Terrain' },
];

const HOOKUP_STEPS = [
  'With the ignition off, locate the red 6-pin Euro 5 connector under the seat.',
  'Attach the 6-pin to 16-pin adapter, then plug in your Bluetooth ELM327.',
  'Turn the ignition on. Pair Classic adapters in Android Bluetooth settings, or scan here for BLE. Tap your adapter to connect.',
];

export const BikeSetup = memo(function BikeSetup({ settings, updateSettings }:
  Pick<AppContextValue, 'settings' | 'updateSettings'>) {
  const save = (patch: Partial<AppSettings>) => void saveSettings(updateSettings, patch);
  const bike = settings.bikeProfile;
  return (
    <>
      <Section title="Preferences">
        <ChoiceRow label="Units" options={UNITS} value={settings.unitSystem}
          onChange={unitSystem => save({ unitSystem })} />
        <ChoiceRow label="Default map style" options={MAP_STYLES} value={settings.mapStyle}
          onChange={mapStyle => save({ mapStyle })} />
        <ToggleRow label="Keep screen awake" detail="While recording a ride" value={settings.keepScreenAwake}
          onChange={keepScreenAwake => save({ keepScreenAwake })} />
        <ToggleRow label="Shift light" detail={`From ${bike.shiftLightRpm.toLocaleString('en-US')} rpm`}
          value={settings.shiftLightEnabled} onChange={shiftLightEnabled => save({ shiftLightEnabled })} />
      </Section>

      <Section title="Bike">
        <View style={styles.bike}>
          <View style={styles.emblem}><ScramblerIcon size={34} color={colors.accentBright} strokeWidth={1.5} /></View>
          <View style={styles.flex}>
            <Text style={styles.name}>{bike.make} {bike.model}</Text>
            <Text style={styles.body}>{bike.year} · {bike.displacementCc} cc single</Text>
          </View>
        </View>
        <MetricStrip style={styles.block} columns={2} metrics={[
          { label: 'Redline', value: bike.redlineRpm.toLocaleString('en-US'), unit: 'rpm' },
          { label: 'Fuel tank', value: bike.fuelTankLiters.toFixed(1), unit: 'L' },
          { label: 'Primary drive', value: bike.primaryRatio.toFixed(3) },
          { label: 'Final drive', value: '14T/43T', unit: bike.finalDriveRatio.toFixed(3) },
        ]} />
        <View style={styles.block}>
          <Text style={styles.kicker}>Gear ratios</Text>
          <View style={styles.gears}>
            {bike.gearRatios.map((ratio, index) => (
              <View key={index} style={styles.gear}>
                <Text style={styles.gearNumber}>{index + 1}</Text>
                <Text style={styles.ratio} numberOfLines={1} adjustsFontSizeToFit>{ratio.toFixed(3)}</Text>
              </View>
            ))}
          </View>
        </View>
        <Disclosure label="OBD-II hookup guide">
          <View style={styles.steps}>
            {HOOKUP_STEPS.map((step, index) => (
              <View key={step} style={styles.step}>
                <Text style={styles.marker}>{index + 1}</Text>
                <Text style={[styles.body, styles.flex]}>{step}</Text>
              </View>
            ))}
          </View>
        </Disclosure>
      </Section>
    </>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bike: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingVertical: spacing.lg },
  emblem: {
    width: 56, height: 56, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.accentMuted,
  },
  name: heading,
  body,
  block: { paddingVertical: spacing.lg },
  kicker: label,
  gears: { flexDirection: 'row', marginTop: spacing.md },
  gear: { flex: 1, alignItems: 'center', gap: spacing.xs },
  gearNumber: { ...numeral, color: colors.accentBright, fontSize: 17 },
  ratio: { ...numeral, color: colors.textSecondary, fontSize: 12, fontWeight: '400' },
  steps: { gap: spacing.md },
  step: { flexDirection: 'row', gap: spacing.md },
  marker: { ...numeral, color: colors.accentBright, fontSize: 13, lineHeight: 19 },
});
