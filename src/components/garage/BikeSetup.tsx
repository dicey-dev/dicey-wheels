import { memo } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SCRAMBLER_400X_PROFILE as bike } from '@/config/bikeProfile';
import type { AppContextValue } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import type { AppSettings } from '@/types';

const choices = [
  { key: 'metric', name: 'Metric', units: 'km/h · °C' },
  { key: 'imperial', name: 'Imperial', units: 'mph · °F' },
] as const;

const steps = [
  'With the ignition off, locate the red 6-pin Euro 5 connector under the seat.',
  'Attach the 6-pin to 16-pin adapter, then plug in your Bluetooth ELM327.',
  'Turn the ignition on. Pair Classic adapters in Android Bluetooth settings, or scan here for BLE. Tap your adapter to connect.',
];

export const BikeSetup = memo(function BikeSetup({ settings, updateSettings }:
  Pick<AppContextValue, 'settings' | 'updateSettings'>) {
  const save = async (patch: Partial<AppSettings>) => {
    try {
      await updateSettings(patch);
    } catch {
      Alert.alert('Could not save preferences', 'This change may be lost when the app restarts.');
    }
  };
  return (
    <>
      <View style={styles.section}>
        <Text style={styles.title}>Preferences</Text>
        <View style={styles.card}>
          <Text style={styles.label}>Units</Text>
          <View style={styles.row}>
            {choices.map(choice => {
              const selected = settings.unitSystem === choice.key;
              return (
                <Pressable key={choice.key} accessibilityRole="radio" accessibilityState={{ checked: selected }}
                  style={[styles.choice, selected && styles.selected]} onPress={() => save({ unitSystem: choice.key })}>
                  <Text style={[styles.label, selected && styles.copper]}>{choice.name}</Text>
                  <Text style={styles.description}>{choice.units}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.label}>Keep screen awake</Text>
              <Text style={styles.description}>While recording a ride</Text>
            </View>
            <Switch accessibilityLabel="Keep screen awake while recording" value={settings.keepScreenAwake}
              onValueChange={keepScreenAwake => save({ keepScreenAwake })}
              trackColor={{ false: colors.surfaceHighlight, true: colors.accent }} />
          </View>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.label}>Shift light</Text>
              <Text style={styles.description}>Above {settings.bikeProfile.shiftLightRpm.toLocaleString('en-US')} RPM</Text>
            </View>
            <Switch accessibilityLabel="Shift light" value={settings.shiftLightEnabled}
              onValueChange={shiftLightEnabled => save({ shiftLightEnabled })}
              trackColor={{ false: colors.surfaceHighlight, true: colors.accent }} />
          </View>
        </View>
      </View>
      <View style={styles.section}>
        <Text style={styles.title}>Bike profile</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <MaterialCommunityIcons name="motorbike" size={36} color={colors.accentBright} />
            <Text style={[styles.title, styles.flex]}>{bike.year} {bike.make} {bike.model}</Text>
          </View>
          <View style={styles.specs}>
            {[
              ['Engine', `${bike.displacementCc} cc`], ['Redline', `${bike.redlineRpm.toLocaleString('en-US')} RPM`],
              ['Fuel tank', `${bike.fuelTankLiters} L`], ['Rear tire', '140/80-17'],
            ].map(([label, value]) => (
              <View key={label} style={styles.spec}>
                <Text style={styles.description}>{label}</Text>
                <Text style={styles.number}>{value}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.label}>{bike.gearRatios.length}-speed gear ratios</Text>
          <View style={styles.ratios}>
            {bike.gearRatios.map((ratio, index) => (
              <View key={index} style={styles.ratio}>
                <Text style={styles.description}>G{index + 1}</Text>
                <Text style={styles.number} adjustsFontSizeToFit numberOfLines={1}>{ratio.toFixed(3)}</Text>
              </View>
            ))}
          </View>
        </View>
      </View>
      <View style={styles.section}>
        <Text style={styles.title}>Scrambler 400X hookup guide</Text>
        <View style={styles.card}>
          {steps.map((step, index) => (
            <View key={step} style={styles.step}>
              <Text style={styles.marker}>0{index + 1}</Text>
              <Text style={[styles.flex, styles.guide]}>{step}</Text>
            </View>
          ))}
        </View>
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  card: {
    borderRadius: radii.lg, borderColor: colors.border, borderWidth: 1,
    padding: spacing.lg, backgroundColor: colors.surface, gap: spacing.lg,
  },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', minHeight: 48 },
  flex: { flex: 1 },
  title: { color: colors.text, fontWeight: '800', fontSize: 19, letterSpacing: -0.4 },
  choice: {
    flex: 1, alignItems: 'center', backgroundColor: colors.bg, borderRadius: radii.md,
    borderWidth: 1, borderColor: colors.border, paddingVertical: spacing.md,
  },
  selected: { backgroundColor: colors.accentMuted, borderColor: colors.accent },
  copper: { color: colors.accentBright },
  label: { color: colors.text, fontWeight: '700', fontSize: 15 },
  description: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
  specs: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
  spec: { width: '50%', gap: spacing.xs },
  number: { color: colors.text, fontFamily: fontMono, fontWeight: '700', fontSize: 15 },
  ratios: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  ratio: {
    flexGrow: 1, flexBasis: '30%', backgroundColor: colors.bg, gap: spacing.xs,
    alignItems: 'center', borderRadius: radii.sm, paddingVertical: spacing.sm,
  },
  step: { flexDirection: 'row', gap: spacing.md },
  marker: { fontFamily: fontMono, fontWeight: '800', color: colors.accentBright, fontSize: 16, lineHeight: 22 },
  guide: { fontSize: 14, color: colors.text, lineHeight: 22 },
});
