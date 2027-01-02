import { memo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ActionButton, Collapsible, formatNumber } from '@/components/live/shared';
import {
  convertSpeed, convertTemp, DEFAULT_CALIBRATION_OFFSETS, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body, fonts, label, numeral } from '@/theme/typography';
import type { CalibrationOffsets, ObdSnapshot } from '@/types';
import { Rows, saveSettings, StepperRow } from './ui';

const OFFSETS = ['speedScalePct', 'speedOffsetKmh', 'rpmOffset', 'coolantOffsetC', 'voltageOffsetV'] as const;

export const CalibrationSection = memo(function CalibrationSection({ calibration, updateSettings }: {
  calibration: CalibrationOffsets;
  updateSettings: AppContextValue['updateSettings'];
}) {
  // Speed always comes from the bike, so saving also retires any older GPS preference.
  const patch = (change: Partial<CalibrationOffsets>) =>
    void saveSettings(updateSettings, { calibration: { ...calibration, ...change, speedSource: 'obd' } });
  const adjusted = OFFSETS.some(key => calibration[key] !== 0);

  const reset = () =>
    Alert.alert('Reset offsets?', 'Speed, RPM, coolant and voltage return to factory readings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reset', style: 'destructive', onPress: () => patch(DEFAULT_CALIBRATION_OFFSETS) },
    ]);

  return (
    <Collapsible title="Calibration" summary={adjusted ? 'Adjusted' : 'Factory readings'}
      summaryColor={adjusted ? colors.accent : undefined}>
      <Rows>
        <OffsetPreview />
        <StepperRow signed label="Speed scale" unit="%" step={0.5} min={-25} max={25} digits={1}
          value={calibration.speedScalePct} onChange={speedScalePct => patch({ speedScalePct })} />
        <StepperRow signed label="Speed offset" unit="km/h" step={0.5} min={-20} max={20} digits={1}
          value={calibration.speedOffsetKmh} onChange={speedOffsetKmh => patch({ speedOffsetKmh })} />
        <StepperRow signed label="RPM offset" unit="rpm" step={25} min={-1000} max={1000}
          value={calibration.rpmOffset} onChange={rpmOffset => patch({ rpmOffset })} />
        <StepperRow signed label="Coolant offset" unit="°C" step={1} min={-20} max={20}
          value={calibration.coolantOffsetC} onChange={coolantOffsetC => patch({ coolantOffsetC })} />
        <StepperRow signed label="Voltage offset" unit="V" step={0.1} min={-2} max={2} digits={1}
          value={calibration.voltageOffsetV} onChange={voltageOffsetV => patch({ voltageOffsetV })} />
        {adjusted && <ActionButton label="Reset offsets" variant="ghost" onPress={reset} style={styles.reset} />}
      </Rows>
    </Collapsible>
  );
});

/** What the ECU sent beside what the app shows. Mounted only while the section is open. */
function OffsetPreview() {
  const { settings, rawObdSnapshot, obdSnapshot } = useAppState();
  const units = settings.unitSystem;
  const live = rawObdSnapshot.connected;
  const rows: Array<[string, string, (snapshot: ObdSnapshot) => string]> = [
    ['Speed', speedUnitLabel(units), s => formatNumber(s.speedKmh === null ? null : convertSpeed(s.speedKmh, units), 1)],
    ['RPM', 'rpm', s => formatNumber(s.rpm)],
    ['Coolant', tempUnitLabel(units), s => formatNumber(s.coolantTempC === null ? null : convertTemp(s.coolantTempC, units))],
    ['Battery', 'V', s => formatNumber(s.batteryVoltage, 1)],
  ];
  return (
    <View style={styles.preview}>
      <View style={styles.previewRow}>
        <Text style={[styles.head, styles.name]}>Live reading</Text>
        <Text style={[styles.head, styles.cell]}>Raw</Text>
        <Text style={[styles.head, styles.cell]}>Adjusted</Text>
      </View>
      {rows.map(([name, unit, read]) => {
        const raw = live ? read(rawObdSnapshot) : '—';
        const shown = live ? read(obdSnapshot) : '—';
        return (
          <View key={name} style={styles.previewRow} accessible>
            <Text style={[styles.body, styles.name]}>{name} <Text style={styles.unit}>{unit}</Text></Text>
            <Text style={[styles.raw, styles.cell]}>{raw}</Text>
            <Text style={[styles.value, styles.cell, raw !== shown && styles.changed]}>{shown}</Text>
          </View>
        );
      })}
      {!live && <Text style={styles.hint}>Connect the bike to preview live values.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { gap: spacing.sm, paddingBottom: spacing.lg },
  previewRow: { flexDirection: 'row', alignItems: 'baseline' },
  head: label,
  name: { flex: 1.4 },
  cell: { flex: 1, textAlign: 'right' },
  body: { ...body, color: colors.text, fontFamily: fonts.medium },
  unit: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 12 },
  raw: { ...numeral, color: colors.textSecondary, fontSize: 15, fontFamily: fonts.medium },
  value: { ...numeral, fontSize: 15 },
  changed: { color: colors.accentBright },
  hint: { ...body, fontSize: 12, color: colors.textMuted },
  reset: { marginTop: spacing.xs },
});
