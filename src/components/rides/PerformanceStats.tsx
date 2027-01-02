import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Collapsible } from '@/components/live/shared';
import {
  convertElevation, convertSpeed, elevationUnitLabel, formatDuration, GRAVITY_MS2, speedUnitLabel,
} from '@/config/bikeProfile';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors, spacing } from '@/theme/colors';
import { fonts, label as labelText, numeral } from '@/theme/typography';
import type { RideStats, UnitSystem } from '@/types';
import type { Moment } from './moments';

interface Stat {
  label: string;
  value: string;
  unit?: string;
  secondary?: string;
  /** Set when the ride still holds the sample behind this peak. */
  moment?: Moment;
}

function StatGroup({ title, stats, onSelect }: {
  title: string;
  stats: Stat[];
  onSelect: (moment: Moment) => void;
}) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>{title}</Text>
      <View style={styles.grid}>
        {stats.map(({ label, value, unit, secondary, moment }) => {
          const content = (
            <>
              <Text style={styles.label}>{label}</Text>
              <Text style={[styles.value, value === '—' && styles.missing]} adjustsFontSizeToFit numberOfLines={1}>
                {value}{unit && value !== '—' ? <Text style={styles.unit}> {unit}</Text> : null}
              </Text>
              {secondary ? <Text style={styles.secondary}>{secondary}</Text> : null}
            </>
          );
          return moment ? (
            <Pressable key={label} accessibilityRole="button" accessibilityHint="Shows this peak on the map and timeline"
              onPress={() => onSelect(moment)} style={({ pressed }) => [styles.cell, pressed && styles.pressed]}>
              {content}
              <Ionicons style={styles.pin} name="locate" size={16} color={colors.accent} />
            </Pressable>
          ) : <View key={label} style={styles.cell}>{content}</View>;
        })}
      </View>
    </View>
  );
}

const fixed = (n: number | null | undefined, digits = 0) => n == null ? '—' : n.toFixed(digits);

/** Ride totals from direct measurements. Bike figures stay blank on rides without the bike. */
export const PerformanceStats = memo(function PerformanceStats({ stats: s, peaks, units, onSelect }: {
  stats: RideStats;
  peaks: Moment[];
  units: UnitSystem;
  onSelect: (moment: Moment) => void;
}) {
  const bike = hasMeasuredObdSpeed(s);
  const speed = (kmh: number) => bike ? convertSpeed(kmh, units).toFixed(1) : '—';
  const altitude = (m: number | null) => fixed(m === null ? null : convertElevation(m, units));
  const peak = (key: string) => peaks.find(moment => moment.key === key);
  const force = (label: string, ms2: number, sign: string, key: string): Stat => ({
    label,
    value: bike ? `${sign}${(ms2 / GRAVITY_MS2).toFixed(2)}` : '—',
    unit: 'G',
    secondary: bike ? `${sign}${ms2.toFixed(1)} m/s²` : undefined,
    moment: peak(key),
  });
  const hasAltitude = s.minAltitudeM !== null;
  const hasRr = s.avgRrMs != null;
  return (
    <Collapsible title="Performance stats" contentStyle={styles.content}>
      <StatGroup title="Speed" onSelect={onSelect} stats={[
        { label: 'Top speed', value: speed(s.topSpeedKmh), unit: speedUnitLabel(units), moment: peak('topSpeed') },
        { label: 'Avg speed', value: speed(s.avgSpeedKmh), unit: speedUnitLabel(units) },
        { label: 'Moving avg', value: speed(s.movingAvgSpeedKmh), unit: speedUnitLabel(units) },
        { label: 'Moving time', value: bike ? formatDuration(s.movingTimeMs) : '—' },
      ]} />
      <StatGroup title="Acceleration" onSelect={onSelect} stats={[
        force('Peak accel', s.maxAccelMs2, '+', 'accel'),
        force('Peak braking', s.maxDecelMs2, '−', 'braking'),
        { label: 'Best 0–60 km/h', value: fixed(bike ? s.bestZeroToSixtySec : null, 2), unit: 's' },
        { label: 'Best 0–100 km/h', value: fixed(bike ? s.bestZeroToHundredSec : null, 2), unit: 's' },
      ]} />
      {s.avgHeartRateBpm != null && (
        <StatGroup title="Rider" onSelect={onSelect} stats={[
          { label: 'Avg heart rate', value: fixed(s.avgHeartRateBpm), unit: 'bpm' },
          { label: 'Max heart rate', value: fixed(s.maxHeartRateBpm), unit: 'bpm', moment: peak('maxHr') },
          ...(hasRr ? [
            { label: 'Avg RR', value: fixed(s.avgRrMs), unit: 'ms' },
            { label: 'RR range', value: `${fixed(s.minRrMs)}–${fixed(s.maxRrMs)}`, unit: 'ms' },
          ] : []),
        ]} />
      )}
      {hasAltitude && (
        <StatGroup title="Elevation" onSelect={onSelect} stats={[
          { label: 'Gain', value: altitude(s.elevationGainM), unit: elevationUnitLabel(units) },
          { label: 'Loss', value: altitude(s.elevationLossM), unit: elevationUnitLabel(units) },
          { label: 'Lowest', value: altitude(s.minAltitudeM), unit: elevationUnitLabel(units) },
          { label: 'Highest', value: altitude(s.maxAltitudeM), unit: elevationUnitLabel(units) },
        ]} />
      )}
    </Collapsible>
  );
});

const styles = StyleSheet.create({
  content: { gap: spacing.xxl },
  group: { gap: spacing.md },
  groupTitle: { color: colors.text, fontSize: 14, fontFamily: fonts.semibold },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.lg },
  cell: { width: '50%', paddingRight: spacing.md, gap: 3 },
  pin: { position: 'absolute', top: 0, right: spacing.lg },
  label: labelText,
  value: { ...numeral, fontSize: 19 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textMuted, fontSize: 12, fontFamily: fonts.medium },
  secondary: { color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 13, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.6 },
});
