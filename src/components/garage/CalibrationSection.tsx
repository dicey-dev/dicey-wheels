import { Alert, StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ActionButton, formatNumber, formatSigned, resultHaptic } from '@/components/live/shared';
import { convertSpeed, DEFAULT_CALIBRATION_OFFSETS, speedUnitLabel } from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body } from '@/theme/typography';
import type { CalibrationOffsets, SpeedSourcePreference } from '@/types';
import { ChoiceRow, saveSettings, Section, StepperRow } from './ui';

const SOURCES: ReadonlyArray<{ value: SpeedSourcePreference; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'obd', label: 'OBD' },
  { value: 'gps', label: 'GPS' },
];
const SOURCE_HINTS: Record<SpeedSourcePreference, string> = {
  auto: 'Uses the bike when connected and falls back to GPS.',
  obd: 'Uses only the bike. Speed reads zero without a connection.',
  gps: 'Uses only GPS, even while the bike is connected.',
};

/** Below this, a 1 km/h rounding step in the ECU reading is too large a share of the speed. */
const MIN_CALIBRATION_KMH = 20;
/** Both readings must describe the same moment. */
const MAX_READING_AGE_MS = 3000;
const SCALE_LIMIT_PCT = 25;

export function CalibrationSection() {
  const { settings, updateSettings, rawObdSnapshot, obdSnapshot, gpsSample } = useAppState();
  const { calibration, unitSystem: units } = settings;
  const patch = (change: Partial<CalibrationOffsets>) =>
    saveSettings(updateSettings, { calibration: { ...calibration, ...change } });

  const now = Date.now();
  const obdReadAt = rawObdSnapshot.rawReadings['010D']?.timestamp ?? rawObdSnapshot.timestamp;
  const obdFresh = rawObdSnapshot.connected && now - obdReadAt <= MAX_READING_AGE_MS;
  const gpsFresh = gpsSample !== null && now - gpsSample.timestamp <= MAX_READING_AGE_MS;
  const rawObdKmh = obdFresh ? rawObdSnapshot.speedKmh : null;
  const bikeKmh = obdFresh ? obdSnapshot.speedKmh : null;
  const gpsKmh = gpsFresh ? gpsSample.speedKmh : null;
  const deltaKmh = bikeKmh !== null && gpsKmh !== null ? bikeKmh - gpsKmh : null;
  const canCalibrate =
    rawObdKmh !== null && gpsKmh !== null &&
    rawObdKmh > MIN_CALIBRATION_KMH && gpsKmh > MIN_CALIBRATION_KMH;

  const autoCalibrate = () => {
    if (rawObdKmh === null || gpsKmh === null) return;
    // Solve raw * (1 + pct / 100) + offset = gps, so a speed offset the rider set stays valid.
    const pct = ((gpsKmh - calibration.speedOffsetKmh) / rawObdKmh - 1) * 100;
    if (Math.abs(pct) > SCALE_LIMIT_PCT) {
      resultHaptic(false);
      Alert.alert(
        'Readings are too far apart',
        'GPS and the bike differ by more than 25%. Hold a steady speed on an open road and try again.'
      );
      return;
    }
    resultHaptic(true);
    void patch({ speedScalePct: Number(pct.toFixed(1)) });
  };

  const reset = () =>
    Alert.alert('Reset calibration?', 'All offsets return to zero and the speed source to Auto.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reset',
        style: 'destructive',
        onPress: () => void saveSettings(updateSettings, { calibration: { ...DEFAULT_CALIBRATION_OFFSETS } }),
      },
    ]);

  const speed = (kmh: number | null) => formatNumber(kmh === null ? null : convertSpeed(kmh, units));
  const unit = speedUnitLabel(units);
  const adjusted = (Object.keys(DEFAULT_CALIBRATION_OFFSETS) as Array<keyof CalibrationOffsets>)
    .some(key => calibration[key] !== DEFAULT_CALIBRATION_OFFSETS[key]);

  return (
    <Section title="Calibration & offsets">
      <View>
        <ChoiceRow label="Speed source" options={SOURCES} value={calibration.speedSource}
          onChange={speedSource => void patch({ speedSource })} />
        <Text style={styles.sourceHint}>{SOURCE_HINTS[calibration.speedSource]}</Text>
      </View>
      <View style={styles.compare}>
        <MetricStrip size="lg" metrics={[
          { label: 'Bike', value: speed(bikeKmh), unit },
          { label: 'GPS', value: speed(gpsKmh), unit },
          {
            label: 'Delta',
            value: formatSigned(deltaKmh === null ? null : convertSpeed(deltaKmh, units)),
            color: deltaKmh === null ? undefined : Math.abs(deltaKmh) < 2 ? colors.green : colors.amber,
          },
        ]} />
        <ActionButton label="Auto-calibrate to GPS" variant="primary" disabled={!canCalibrate}
          onPress={autoCalibrate} />
        {!canCalibrate && (
          <Text style={styles.hint}>
            Needs the bike connected, a GPS fix and a steady speed above{' '}
            {Math.round(convertSpeed(MIN_CALIBRATION_KMH, units))} {unit}.
          </Text>
        )}
      </View>
      <StepperRow label="Speed scale" unit="%" step={0.5} limit={SCALE_LIMIT_PCT} digits={1}
        value={calibration.speedScalePct} onChange={speedScalePct => void patch({ speedScalePct })} />
      <StepperRow label="Speed offset" unit="km/h" step={0.5} limit={20} digits={1}
        value={calibration.speedOffsetKmh} onChange={speedOffsetKmh => void patch({ speedOffsetKmh })} />
      <StepperRow label="RPM offset" unit="rpm" step={25} limit={1000} digits={0}
        value={calibration.rpmOffset} onChange={rpmOffset => void patch({ rpmOffset })} />
      <StepperRow label="Coolant offset" unit="°C" step={1} limit={20} digits={0}
        value={calibration.coolantOffsetC} onChange={coolantOffsetC => void patch({ coolantOffsetC })} />
      <StepperRow label="Voltage offset" unit="V" step={0.1} limit={2} digits={1}
        value={calibration.voltageOffsetV} onChange={voltageOffsetV => void patch({ voltageOffsetV })} />
      {adjusted && <ActionButton label="Reset calibration" variant="ghost" onPress={reset} style={styles.reset} />}
    </Section>
  );
}

const styles = StyleSheet.create({
  sourceHint: { ...body, marginTop: -spacing.xs, paddingBottom: spacing.lg },
  compare: { gap: spacing.lg, paddingVertical: spacing.lg },
  hint: { ...body, textAlign: 'center' },
  reset: { marginVertical: spacing.xs },
});
