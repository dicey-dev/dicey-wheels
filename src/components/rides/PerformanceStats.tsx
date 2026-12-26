import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  convertDistance, convertElevation, convertSpeed, convertTemp, distanceUnitLabel, elevationUnitLabel,
  formatDuration, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import type { PeakEvent, RideStats, UnitSystem } from '@/types';

interface Stat {
  label: string;
  value: string;
  unit?: string;
  secondary?: string;
  event?: PeakEvent | null;
}

function StatGroup({ title, stats, onPeak }: {
  title: string;
  stats: Stat[];
  onPeak?: (event: PeakEvent) => void;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{title}</Text>
      <View style={styles.grid}>
        {stats.map(({ label, value, unit, secondary, event }) => {
          const content = (
            <>
              <Text style={styles.label}>{label}</Text>
              <Text style={[styles.value, event && styles.highlight]} adjustsFontSizeToFit numberOfLines={1}>
                {value}{unit && value !== '—' && <Text style={styles.unit}> {unit}</Text>}
              </Text>
              {secondary && <Text style={styles.secondary}>{secondary}</Text>}
            </>
          );
          return event && onPeak ? (
            <Pressable key={label} accessibilityRole="button" accessibilityHint="Show this peak on the map and chart"
              onPress={() => onPeak(event)} style={({ pressed }) => [styles.cell, pressed && styles.pressed]}>
              <Ionicons style={styles.pin} name="locate" size={16} color={colors.accentBright} />
              {content}
            </Pressable>
          ) : <View key={label} style={styles.cell}>{content}</View>;
        })}
      </View>
    </View>
  );
}

const fixed = (n: number | null, precision = 0) => n === null ? '—' : n.toFixed(precision);

export const PerformanceStats = memo(function PerformanceStats({ stats: s, units, onPeak }: {
  stats: RideStats;
  units: UnitSystem;
  onPeak: (event: PeakEvent) => void;
}) {
  const speed = (n: number) => convertSpeed(n, units).toFixed(1);
  const temp = (n: number | null) => n === null ? '—' : convertTemp(n, units).toFixed(1);
  const altitude = (n: number | null) => n === null ? '—' : convertElevation(n, units).toFixed(0);
  const battery = s.minBatteryVoltage === null || s.maxBatteryVoltage === null
    ? '—' : `${fixed(s.minBatteryVoltage, 2)}–${fixed(s.maxBatteryVoltage, 2)}`;
  return (
    <>
      <StatGroup title="Speed & distance" onPeak={onPeak} stats={[
        { label: 'Distance', value: convertDistance(s.distanceKm, units).toFixed(2), unit: distanceUnitLabel(units) },
        { label: 'Top speed', value: speed(s.topSpeedKmh), unit: speedUnitLabel(units), event: s.topSpeedEvent },
        { label: 'Total time', value: formatDuration(s.durationMs) },
        { label: 'Moving time', value: formatDuration(s.movingTimeMs) },
        { label: 'Avg speed', value: speed(s.avgSpeedKmh), unit: speedUnitLabel(units) },
        { label: 'Moving avg speed', value: speed(s.movingAvgSpeedKmh), unit: speedUnitLabel(units) },
      ]} />
      <StatGroup title="Dynamics" onPeak={onPeak} stats={[
        { label: 'Top acceleration', value: `+${fixed(s.maxAccelMs2, 2)}`, unit: 'm/s²',
          secondary: `+${fixed(s.maxAccelG, 2)} G`, event: s.maxAccelEvent },
        { label: 'Peak braking', value: `-${fixed(s.maxDecelMs2, 2)}`, unit: 'm/s²',
          secondary: `-${fixed(s.maxDecelG, 2)} G`, event: s.maxDecelEvent },
        { label: 'Max lean left', value: `${fixed(s.maxLeanLeftDeg, 1)}°` },
        { label: 'Max lean right', value: `${fixed(s.maxLeanRightDeg, 1)}°` },
        { label: 'Best 0–60 km/h', value: fixed(s.bestZeroToSixtySec, 2), unit: 's' },
        { label: 'Best 0–100 km/h', value: fixed(s.bestZeroToHundredSec, 2), unit: 's' },
      ]} />
      {s.hasObdData && (
        <StatGroup title="Engine & bike" stats={[
          { label: 'Max RPM', value: fixed(s.maxRpm) },
          { label: 'Avg RPM', value: fixed(s.avgRpm) },
          { label: 'Max throttle', value: fixed(s.maxThrottlePct, 1), unit: '%' },
          { label: 'Avg engine load', value: fixed(s.avgEngineLoadPct, 1), unit: '%' },
          { label: 'Max coolant', value: temp(s.maxCoolantTempC), unit: tempUnitLabel(units) },
          { label: 'Max oil temp', value: temp(s.maxOilTempC), unit: tempUnitLabel(units) },
          { label: 'Battery min–max', value: battery, unit: 'V' },
          { label: 'Discovered PIDs', value: String(s.discoveredPidCount) },
        ]} />
      )}
      <StatGroup title="Elevation" stats={[
        { label: 'Elevation gain', value: altitude(s.elevationGainM), unit: elevationUnitLabel(units) },
        { label: 'Elevation loss', value: altitude(s.elevationLossM), unit: elevationUnitLabel(units) },
        { label: 'Min altitude', value: altitude(s.minAltitudeM), unit: elevationUnitLabel(units) },
        { label: 'Max altitude', value: altitude(s.maxAltitudeM), unit: elevationUnitLabel(units) },
      ]} />
    </>
  );
});

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  heading: { color: colors.text, fontSize: 19, fontWeight: '800', letterSpacing: -0.4 },
  grid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 1, overflow: 'hidden',
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.border,
  },
  cell: { flexBasis: '49%', flexGrow: 1, padding: spacing.md, gap: spacing.xs, backgroundColor: colors.surface },
  pin: { position: 'absolute', top: spacing.md, right: spacing.sm },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', paddingRight: 12 },
  value: { fontFamily: fontMono, fontVariant: ['tabular-nums'], fontWeight: '700', color: colors.text, fontSize: 20 },
  unit: { color: colors.textSecondary, fontSize: 12 },
  secondary: { color: colors.text, fontSize: 13, fontFamily: fontMono },
  highlight: { color: colors.accentBright },
  pressed: { backgroundColor: colors.accentMuted },
});
