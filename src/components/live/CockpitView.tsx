import React from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ScramblerTachometer } from '@/components/gauges/ScramblerTachometer';
import { GForceBar, TelemetryCard, TelemetryCardProps } from '@/components/gauges/TelemetryCard';
import {
  convertElevation,
  convertTemp,
  elevationUnitLabel,
  formatDuration,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { heading } from '@/theme/typography';
import { AppSettings, ObdSnapshot, RideStats, TelemetrySample } from '@/types';
import {
  BATTERY_WARNING_V,
  COOLANT_WARNING_C,
  formatLean,
  formatNumber,
  formatSigned,
  LeanGauge,
  liveSpeedKmh,
  tachShiftRpm,
} from './shared';

const Tachometer = React.memo(ScramblerTachometer);
const GForce = React.memo(GForceBar);
const Card = React.memo(TelemetryCard);

export interface CockpitViewProps {
  snapshot: ObdSnapshot;
  liveSample: TelemetrySample | null;
  stats: RideStats;
  settings: AppSettings;
  /** Connection prompt, shown above the gauges while no bike is connected. */
  header?: React.ReactNode;
  /** Heart rate card, while a watch is connected. */
  rider?: React.ReactNode;
}

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <View style={styles.group}>
    <Text style={styles.groupTitle} accessibilityRole="header">
      {title}
    </Text>
    <View style={styles.grid}>{children}</View>
  </View>
);

export const CockpitView: React.FC<CockpitViewProps> = ({
  snapshot,
  liveSample,
  stats,
  settings,
  header,
  rider,
}) => {
  const { width } = useWindowDimensions();
  const units = settings.unitSystem;
  const cellWidth = width >= 600 ? '25%' : '50%';
  const tachSize = Math.min(220, width - spacing.lg * 2 - 124);

  /** A connected ECU that never reports a value should not look like a loading state. */
  const card = (
    label: string,
    raw: number | null,
    value: string,
    rest: Partial<TelemetryCardProps> = {}
  ): React.ReactElement => (
    <View key={label} style={[styles.cell, { width: cellWidth }]}>
      <Card
        label={label}
        value={value}
        {...rest}
        unit={raw === null ? undefined : rest.unit}
        subtitle={raw === null && snapshot.connected ? 'Not reported' : rest.subtitle}
      />
    </View>
  );
  const percent = (label: string, raw: number | null, rest: Partial<TelemetryCardProps> = {}) =>
    card(label, raw, formatNumber(raw), {
      unit: '%',
      progress: raw === null ? null : raw / 100,
      ...rest,
    });
  const temperature = (label: string, celsius: number | null, warnAtC?: number) => {
    const warning = warnAtC !== undefined && celsius !== null && celsius >= warnAtC;
    return card(
      label,
      celsius,
      formatNumber(celsius === null ? null : convertTemp(celsius, units)),
      {
        unit: tempUnitLabel(units),
        warning,
        subtitle: warning ? 'Running hot' : undefined,
        accentColor: colors.cyan,
      }
    );
  };

  const { batteryVoltage } = snapshot;
  const altitudeM = liveSample?.altitudeM ?? null;
  const lean = liveSample?.leanAngleDeg ?? null;
  const lowBattery = batteryVoltage !== null && batteryVoltage < BATTERY_WARNING_V;

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {header}

      <View style={styles.hero}>
        <Tachometer
          rpm={snapshot.rpm}
          speedKmh={liveSpeedKmh(snapshot, liveSample, settings.calibration.speedSource)}
          gear={liveSample?.gear ?? null}
          throttlePct={snapshot.throttlePct}
          redlineRpm={settings.bikeProfile.redlineRpm}
          shiftLightRpm={tachShiftRpm(settings)}
          units={units}
          size={tachSize}
        />
        <LeanGauge
          leanDeg={lean === null ? null : Math.round(lean)}
          maxLeftDeg={stats.maxLeanLeftDeg}
          maxRightDeg={stats.maxLeanRightDeg}
          style={styles.lean}
        />
      </View>
      <GForce
        accelMs2={liveSample?.accelMs2 ?? 0}
        maxAccelMs2={stats.maxAccelMs2}
        maxDecelMs2={stats.maxDecelMs2}
      />

      {rider}

      <Group title="Engine">
        {percent('Throttle', snapshot.throttlePct, { accentColor: colors.cyan })}
        {percent('Engine load', snapshot.engineLoadPct)}
        {card(
          'Timing advance',
          snapshot.timingAdvanceDeg,
          formatSigned(snapshot.timingAdvanceDeg),
          { unit: '°' }
        )}
        {card(
          'Run time',
          snapshot.runTimeSec,
          snapshot.runTimeSec === null ? '—' : formatDuration(snapshot.runTimeSec * 1000)
        )}
      </Group>

      <Group title="Thermal">
        {temperature('Coolant', snapshot.coolantTempC, COOLANT_WARNING_C)}
        {temperature('Engine oil', snapshot.oilTempC)}
        {temperature('Intake air', snapshot.intakeTempC)}
        {temperature('Ambient', snapshot.ambientTempC)}
        {temperature('Catalyst', snapshot.catalystTempC)}
      </Group>

      <Group title="Fuel & air">
        {card('Manifold', snapshot.mapKpa, formatNumber(snapshot.mapKpa), {
          unit: 'kPa',
        })}
        {card('Mass air flow', snapshot.mafGs, formatNumber(snapshot.mafGs, 2), { unit: 'g/s' })}
        {percent('Fuel level', snapshot.fuelLevelPct, { accentColor: colors.gold })}
        {card('Fuel rate', snapshot.fuelRateLph, formatNumber(snapshot.fuelRateLph, 2), {
          unit: 'L/h',
        })}
        {card(
          'Short fuel trim',
          snapshot.shortTermFuelTrimPct,
          formatSigned(snapshot.shortTermFuelTrimPct),
          { unit: '%' }
        )}
        {card(
          'Long fuel trim',
          snapshot.longTermFuelTrimPct,
          formatSigned(snapshot.longTermFuelTrimPct),
          { unit: '%' }
        )}
        {card('Lambda', snapshot.lambda, formatNumber(snapshot.lambda, 3), { unit: 'λ' })}
        {card('O2 sensor', snapshot.o2Voltage, formatNumber(snapshot.o2Voltage, 3), {
          unit: 'V',
        })}
      </Group>

      <Group title="Chassis">
        {card('Battery', batteryVoltage, formatNumber(batteryVoltage, 1), {
          unit: 'V',
          warning: lowBattery,
          subtitle: lowBattery ? 'Low voltage' : undefined,
          accentColor: colors.green,
        })}
        {card('Barometer', snapshot.barometricKpa, formatNumber(snapshot.barometricKpa), {
          unit: 'kPa',
        })}
        {card(
          'GPS altitude',
          altitudeM ?? 0,
          formatNumber(altitudeM === null ? null : convertElevation(altitudeM, units)),
          {
            unit: altitudeM === null ? undefined : elevationUnitLabel(units),
            subtitle: altitudeM === null ? 'Waiting for GPS' : undefined,
          }
        )}
        {card('Lateral force', liveSample?.lateralG ?? null, formatSigned(liveSample?.lateralG, 2), {
          unit: 'G',
        })}
      </Group>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lean: { flex: 1 },
  group: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  groupTitle: { ...heading, fontSize: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.xl },
  cell: { flexDirection: 'row', paddingRight: spacing.lg },
});
