import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatNumber, formatSigned } from '@/components/live/shared';
import { getMetricValue } from '@/components/map/heatmapUtils';
import {
  convertDistance, convertSpeed, convertTemp, distanceUnitLabel, formatDuration, GRAVITY_MS2,
  speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import type { HeatmapMetric, TelemetrySample, UnitSystem } from '@/types';

/** Exact readings at the shared cursor, or a hint about how to place it. */
export function TelemetryStrip({ sample, sampleCount, units, clear, hasTrack }: {
  sample?: TelemetrySample;
  sampleCount: number;
  hasTrack: boolean;
  units: UnitSystem;
  clear: () => void;
}) {
  if (!sample) {
    return (
      <View style={[styles.card, styles.empty]}>
        <Text style={styles.hint}>
          {!sampleCount ? 'No telemetry samples were saved.'
            : hasTrack ? 'Tap the route or drag the timeline to inspect a moment.'
            : 'Drag the timeline to inspect a moment.'}
        </Text>
      </View>
    );
  }
  const read = (metric: HeatmapMetric, convert: (value: number) => string) => {
    const value = getMetricValue(sample, metric);
    return value === null ? null : convert(value);
  };
  const readings: Array<{ label: string; value: string | null; unit: string; color?: string }> = [
    { label: 'Speed', value: read('speed', v => formatNumber(convertSpeed(v, units))), unit: speedUnitLabel(units) },
    { label: 'RPM', value: read('rpm', v => Math.round(v).toLocaleString('en-US')), unit: '' },
    { label: 'Accel', value: read('accel', v => formatSigned(v / GRAVITY_MS2, 2)), unit: 'G' },
    { label: 'Throttle', value: read('throttle', v => formatNumber(v)), unit: '%' },
    { label: 'Coolant', value: read('coolant', v => formatNumber(convertTemp(v, units))), unit: tempUnitLabel(units) },
    { label: '♥ HR', value: read('hr', v => formatNumber(v)), unit: 'bpm', color: colors.hr },
    { label: 'RR', value: read('hrv', v => formatNumber(v)), unit: 'ms' },
  ];
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.time}>{formatDuration(sample.elapsedMs)}</Text>
        <Text style={styles.distance}>
          {convertDistance(sample.distanceKm, units).toFixed(1)} {distanceUnitLabel(units)}
        </Text>
        {sample.isHighlight && <Ionicons name="star" size={14} color={colors.gold} accessibilityLabel="Highlight" />}
        <Pressable accessibilityRole="button" accessibilityLabel="Clear selected moment" onPress={clear}
          hitSlop={16} style={styles.clear}>
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
      <View style={styles.readings}>
        {readings.map(({ label, value, unit, color }) => (
          <View key={label} style={styles.reading} accessible
            accessibilityLabel={`${label} ${value ?? 'no reading'} ${value === null ? '' : unit}`}>
            <Text style={[styles.label, color ? { color } : null]} numberOfLines={1}>{label}</Text>
            <Text style={[styles.value, value === null && styles.missing]} numberOfLines={1} adjustsFontSizeToFit>
              {value ?? '—'}{value !== null && unit ? <Text style={styles.unit}> {unit}</Text> : null}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Same height with and without a selection, so the timeline does not move under the finger.
  card: {
    minHeight: 134, backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1,
    borderColor: colors.border, padding: spacing.md, gap: spacing.sm,
  },
  empty: { justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  time: { ...numeral, color: colors.accentBright, fontSize: 16 },
  distance: { color: colors.textSecondary, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  clear: { marginLeft: 'auto' },
  readings: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm },
  reading: { width: '25%', paddingRight: spacing.xs },
  label: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  value: { ...numeral, fontSize: 16 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  hint: { ...body, textAlign: 'center' },
});
