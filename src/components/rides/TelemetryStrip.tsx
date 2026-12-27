import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { formatLean, formatNumber, formatSigned } from '@/components/live/shared';
import {
  convertSpeed, convertTemp, formatDuration, formatGear, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';

/** The sample picked on the map or chart, or a hint about how to pick one. */
export function TelemetryStrip({ sample, sampleCount, units, clear, hasTrack }: {
  sample?: TelemetrySample;
  sampleCount: number;
  hasTrack: boolean;
  units: UnitSystem;
  clear: () => void;
}) {
  if (!sample) {
    return (
      <Text style={styles.hint}>
        {!sampleCount ? 'No telemetry samples were saved.'
          : hasTrack ? 'Tap the route or drag the chart to inspect a moment.'
          : 'Drag the chart to inspect a moment.'}
      </Text>
    );
  }
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.time}>{formatDuration(sample.elapsedMs)}</Text>
        {sample.isHighlight && <Text style={styles.star}>★ Highlight</Text>}
        <Pressable accessibilityRole="button" accessibilityLabel="Clear selected moment" onPress={clear}
          hitSlop={14} style={styles.clear}>
          <Text style={styles.link}>Clear</Text>
        </Pressable>
      </View>
      <MetricStrip columns={3} metrics={[
        { label: 'Speed', value: formatNumber(convertSpeed(sample.speedKmh, units)), unit: speedUnitLabel(units) },
        { label: 'RPM', value: formatNumber(sample.rpm) },
        { label: 'Gear', value: formatGear(sample.gear) },
        { label: 'Accel', value: formatSigned(sample.accelG, 2), unit: 'G' },
        { label: 'Lean', value: formatLean(sample.leanAngleDeg) },
        sample.heartRateBpm != null
          ? { label: 'Heart', value: formatNumber(sample.heartRateBpm), unit: 'bpm' }
          : {
            label: 'Coolant',
            value: sample.coolantTempC === null ? '—' : formatNumber(convertTemp(sample.coolantTempC, units)),
            unit: sample.coolantTempC === null ? undefined : tempUnitLabel(units),
          },
      ]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  time: { ...numeral, color: colors.accentBright, fontSize: 16 },
  star: { color: colors.gold, fontSize: 13, fontWeight: '600' },
  clear: { marginLeft: 'auto' },
  link: { fontSize: 14, color: colors.textSecondary, fontWeight: '600' },
  hint: { ...body, textAlign: 'center', paddingVertical: spacing.xs },
});
