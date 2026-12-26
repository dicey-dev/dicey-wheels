import React from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { ScramblerTachometer } from '@/components/gauges/ScramblerTachometer';
import { GForceBar, TelemetryCard, TelemetryCardProps } from '@/components/gauges/TelemetryCard';
import {
  convertElevation,
  convertTemp,
  elevationUnitLabel,
  formatDuration,
  formatGear,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, spacing } from '@/theme/colors';
import { AppSettings, ObdSnapshot, RideStats, TelemetrySample } from '@/types';
import {
  BATTERY_WARNING_V,
  COOLANT_WARNING_C,
  formatLean,
  formatNumber,
  formatSigned,
  LeanGauge,
  SectionTitle,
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
}

export const CockpitView: React.FC<CockpitViewProps> = ({
  snapshot,
  liveSample,
  stats,
  settings,
  header,
}) => {
  const { width } = useWindowDimensions();
  const units = settings.unitSystem;
  const { redlineRpm } = settings.bikeProfile;
  const columns = width >= 600 ? 4 : 2;
  const cellWidth = Math.floor(
    (width - spacing.md * 2 - spacing.sm * (columns - 1)) / columns
  );
  const tachSize = Math.min(195, width - spacing.md * 2 - spacing.sm - 124);

  /** A connected ECU that never reports a value should not look like a loading state. */
  const card = (
    label: string,
    raw: number | null,
    value: string,
    rest: Partial<TelemetryCardProps> = {}
  ): React.ReactElement => (
    <View key={label} style={[styles.cell, { width: cellWidth }]}>
      <Card
        compact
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

  const { rpm, batteryVoltage } = snapshot;
  const gear = liveSample?.gear ?? null;
  const altitudeM = liveSample?.altitudeM ?? null;
  const lean = liveSample?.leanAngleDeg ?? null;
  const lowBattery = batteryVoltage !== null && batteryVoltage < BATTERY_WARNING_V;

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {header}

      <View style={styles.hero}>
        <Tachometer
          rpm={rpm}
          speedKmh={snapshot.speedKmh ?? liveSample?.speedKmh ?? 0}
          gear={gear}
          throttlePct={snapshot.throttlePct}
          redlineRpm={redlineRpm}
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

      <SectionTitle title="Engine" />
      <View style={styles.grid}>
        {card('Engine RPM', rpm, rpm === null ? '—' : Math.round(rpm).toLocaleString(), {
          unit: 'rpm',
          progress: rpm === null ? null : rpm / redlineRpm,
          warning: rpm !== null && rpm >= redlineRpm,
        })}
        {percent('Throttle', snapshot.throttlePct, { accentColor: colors.cyan })}
        {percent('Engine load', snapshot.engineLoadPct)}
        {card(
          'Timing advance',
          snapshot.timingAdvanceDeg,
          formatSigned(snapshot.timingAdvanceDeg),
          { unit: '°' }
        )}
        {card('Gear', gear ?? 0, formatGear(gear), { subtitle: 'Estimated from RPM and speed' })}
        {card(
          'Run time',
          snapshot.runTimeSec,
          snapshot.runTimeSec === null ? '—' : formatDuration(snapshot.runTimeSec * 1000)
        )}
      </View>

      <SectionTitle title="Thermal" />
      <View style={styles.grid}>
        {temperature('Coolant', snapshot.coolantTempC, COOLANT_WARNING_C)}
        {temperature('Engine oil', snapshot.oilTempC)}
        {temperature('Intake air', snapshot.intakeTempC)}
        {temperature('Ambient', snapshot.ambientTempC)}
        {temperature('Catalyst', snapshot.catalystTempC)}
      </View>

      <SectionTitle title="Fuel & air" />
      <View style={styles.grid}>
        {card('Manifold pressure', snapshot.mapKpa, formatNumber(snapshot.mapKpa), {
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
      </View>

      <SectionTitle title="Electrical & chassis" />
      <View style={styles.grid}>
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
        {card('Lean angle', lean ?? 0, formatLean(lean), { subtitle: 'Phone sensors' })}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lean: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  cell: { flexDirection: 'row' },
});
