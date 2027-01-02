import React from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RpmBar } from '@/components/gauges/RpmBar';
import { TelemetryCard, TelemetryCardProps } from '@/components/gauges/TelemetryCard';
import {
  convertSpeed,
  convertTemp,
  formatDuration,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import { AppSettings, EcuInfo, ObdSnapshot } from '@/types';
import {
  BATTERY_WARNING_V,
  Collapsible,
  COOLANT_DANGER_C,
  COOLANT_WARNING_C,
  formatNumber,
  formatSigned,
  liveRpm,
  liveSpeedKmh,
} from './shared';

const Card = React.memo(TelemetryCard);

export interface OverviewViewProps {
  snapshot: ObdSnapshot;
  ecuInfo: EcuInfo | null;
  settings: AppSettings;
  /** Watch group. */
  rider: React.ReactNode;
}

/** Bike health at a glance: what can hurt the engine first, everything else behind a tap. */
export const OverviewView: React.FC<OverviewViewProps> = ({ snapshot, ecuInfo, settings, rider }) => {
  const { width } = useWindowDimensions();
  const units = settings.unitSystem;
  const { redlineRpm, shiftLightRpm } = settings.bikeProfile;
  const cellWidth = width >= 600 ? '25%' : '50%';

  /** A connected ECU that never reports a value should not look like a loading state. */
  const card = (
    label: string,
    raw: number | null,
    value: string,
    unit?: string
  ): React.ReactElement => (
    <View key={label} style={[styles.cell, { width: cellWidth }]}>
      <Card label={label} value={value} unit={unit} subtitle={raw === null ? 'Not reported' : undefined} />
    </View>
  );
  const plain = (label: string, raw: number | null, unit: string, digits = 0) =>
    card(label, raw, formatNumber(raw, digits), unit);
  const signed = (label: string, raw: number | null, unit: string) =>
    card(label, raw, formatSigned(raw), unit);
  const temperature = (label: string, celsius: number | null) =>
    card(
      label,
      celsius,
      formatNumber(celsius === null ? null : convertTemp(celsius, units)),
      tempUnitLabel(units)
    );

  const { coolantTempC, batteryVoltage, throttlePct, engineLoadPct, intakeTempC, runTimeSec } = snapshot;
  const rpm = liveRpm(snapshot);
  const speedKmh = liveSpeedKmh(snapshot);
  const coolant: Partial<TelemetryCardProps> =
    coolantTempC === null
      ? { subtitle: 'Not reported' }
      : coolantTempC >= COOLANT_DANGER_C
        ? { alertColor: colors.red, subtitle: 'Overheating. Stop safely.' }
        : coolantTempC >= COOLANT_WARNING_C
          ? { alertColor: colors.warning, subtitle: 'Running hot' }
          : { subtitle: coolantTempC < 60 ? 'Warming up' : 'Normal' };
  const battery: Partial<TelemetryCardProps> =
    batteryVoltage === null
      ? { subtitle: 'Not reported' }
      : batteryVoltage < BATTERY_WARNING_V
        ? { alertColor: colors.warning, subtitle: 'Low voltage' }
        : { subtitle: 'Normal' };

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.row}>
        <Card
          boxed
          label="Coolant"
          value={formatNumber(coolantTempC === null ? null : convertTemp(coolantTempC, units))}
          unit={tempUnitLabel(units)}
          {...coolant}
        />
        <Card boxed label="Battery" value={formatNumber(batteryVoltage, 1)} unit="V" {...battery} />
      </View>
      <View style={styles.row}>
        <TelemetryCard
          boxed
          label="Engine RPM"
          value={rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US')}
          unit="rpm"
          alertColor={rpm !== null && rpm >= shiftLightRpm ? colors.red : undefined}
        >
          <View style={styles.bar}>
            <RpmBar rpm={rpm} redZoneRpm={shiftLightRpm} redlineRpm={redlineRpm} height={4} />
          </View>
        </TelemetryCard>
        <Card
          boxed
          label="Throttle"
          value={formatNumber(throttlePct)}
          unit="%"
          progress={(throttlePct ?? 0) / 100}
        />
      </View>
      <View style={styles.trio}>
        <Card
          label="OBD speed"
          value={formatNumber(speedKmh === null ? null : convertSpeed(speedKmh, units))}
          unit={speedUnitLabel(units)}
        />
        <Card label="Load" value={formatNumber(engineLoadPct)} unit="%" />
        <Card
          label="Intake"
          value={formatNumber(intakeTempC === null ? null : convertTemp(intakeTempC, units))}
          unit={tempUnitLabel(units)}
        />
      </View>

      <EngineLight ecuInfo={ecuInfo} />

      <Collapsible title="Engine & air" contentStyle={styles.grid}>
        {signed('Timing advance', snapshot.timingAdvanceDeg, '°')}
        {card('Run time', runTimeSec, runTimeSec === null ? '—' : formatDuration(runTimeSec * 1000))}
        {temperature('Engine oil', snapshot.oilTempC)}
        {temperature('Ambient air', snapshot.ambientTempC)}
        {plain('Manifold pressure', snapshot.mapKpa, 'kPa')}
        {plain('Mass air flow', snapshot.mafGs, 'g/s', 2)}
        {plain('Barometer', snapshot.barometricKpa, 'kPa')}
      </Collapsible>

      <Collapsible title="Fuel & emissions" contentStyle={styles.grid}>
        {plain('Fuel level', snapshot.fuelLevelPct, '%')}
        {plain('Fuel rate', snapshot.fuelRateLph, 'L/h', 2)}
        {signed('Short fuel trim', snapshot.shortTermFuelTrimPct, '%')}
        {signed('Long fuel trim', snapshot.longTermFuelTrimPct, '%')}
        {plain('Lambda', snapshot.lambda, 'λ', 3)}
        {plain('O₂ sensor', snapshot.o2Voltage, 'V', 3)}
        {temperature('Catalyst', snapshot.catalystTempC)}
      </Collapsible>

      {rider}
    </ScrollView>
  );
};

/** What the ECU itself says about its warning light, in words as well as colour. */
const EngineLight = React.memo(function EngineLight({ ecuInfo }: { ecuInfo: EcuInfo | null }) {
  const on = ecuInfo?.milOn === true;
  const color = ecuInfo === null ? colors.textMuted : on ? colors.red : colors.green;
  return (
    <View style={styles.light} accessible>
      <Ionicons
        name={ecuInfo === null ? 'help-circle-outline' : on ? 'warning' : 'checkmark-circle'}
        size={20}
        color={color}
      />
      <Text style={styles.lightText}>
        {ecuInfo === null
          ? 'Engine warning light not read'
          : on
            ? `Engine warning light on · ${ecuInfo.dtcCount} ${ecuInfo.dtcCount === 1 ? 'code' : 'codes'}`
            : 'Engine warning light off'}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md },
  trio: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  bar: { marginTop: spacing.xs },
  light: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
  },
  lightText: { color: colors.text, fontSize: 14, fontFamily: fonts.medium, flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.xl, paddingTop: spacing.xs },
  cell: { flexDirection: 'row', paddingRight: spacing.lg },
});
