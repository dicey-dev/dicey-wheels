import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  convertDistance, convertSpeed, convertTemp, distanceUnitLabel, formatDuration,
  formatGear, speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import type { RideStats, TelemetrySample, UnitSystem } from '@/types';

function signed(value: number) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
}

export function TelemetryStrip({ sample, stats, units, clear, hasTrack }: {
  sample?: TelemetrySample;
  hasTrack: boolean;
  stats: RideStats;
  units: UnitSystem;
  clear: () => void;
}) {
  const speed = (kmh: number) => `${convertSpeed(kmh, units).toFixed(1)} ${speedUnitLabel(units)}`;
  const values = sample ? [
    ['Speed', speed(sample.speedKmh)],
    ['RPM', sample.rpm?.toFixed(0) ?? '—'],
    ['Gear', formatGear(sample.gear)],
    ['Throttle', sample.throttlePct === null ? '—' : `${sample.throttlePct.toFixed(1)}%`],
    ['Lean', `${Math.abs(sample.leanAngleDeg).toFixed(1)}° ${sample.leanAngleDeg < 0 ? 'L' : sample.leanAngleDeg > 0 ? 'R' : ''}`],
    ['Coolant', sample.coolantTempC === null ? '—' : `${convertTemp(sample.coolantTempC, units).toFixed(1)}${tempUnitLabel(units)}`],
  ] : [
    ['Distance', `${convertDistance(stats.distanceKm, units).toFixed(2)} ${distanceUnitLabel(units)}`],
    ['Duration', formatDuration(stats.durationMs)],
    ['Avg speed', speed(stats.avgSpeedKmh)],
    ['Top speed', speed(stats.topSpeedKmh)],
    ['Acceleration', `+${stats.maxAccelMs2.toFixed(2)} m/s²`],
    ['Braking', `-${stats.maxDecelMs2.toFixed(2)} m/s²`],
  ];

  return (
    <View style={styles.strip}>
      <View style={styles.banner}>
        {sample ? (
          <>
            <Text style={styles.time} numberOfLines={1} adjustsFontSizeToFit>
              +{formatDuration(sample.elapsedMs)}.{String(Math.floor(sample.elapsedMs % 1000)).padStart(3, '0')}
            </Text>
            <Text style={styles.force} numberOfLines={2} adjustsFontSizeToFit>
              {signed(sample.accelMs2)} m/s²{'\n'}{signed(sample.accelG)} G
            </Text>
            <Pressable accessibilityRole="button" onPress={clear} style={styles.clear}>
              <Text style={styles.link}>Clear</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Ionicons name="locate-outline" size={18} color={colors.accentBright} />
            <Text style={styles.hint}>
              {!stats.sampleCount ? 'No telemetry samples were saved.'
                : hasTrack ? 'Tap the route or drag the chart to inspect a point'
                : 'Drag the chart to inspect a point'}
            </Text>
          </>
        )}
      </View>
      <View style={styles.values}>
        {values.map(([label, value]) => (
          <View key={label} style={styles.cell}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.label}>{label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.value}>{value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { backgroundColor: colors.surface, borderRadius: radii.md, paddingHorizontal: spacing.md },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: 1,
    borderColor: colors.border, minHeight: 48,
  },
  time: { fontFamily: fontMono, fontSize: 13, color: colors.accentBright, fontWeight: '700', flexShrink: 1 },
  force: { fontFamily: fontMono, color: colors.text, fontSize: 12, flex: 1, textAlign: 'center' },
  clear: { minHeight: 48, minWidth: 45, justifyContent: 'center', alignItems: 'center' },
  link: { fontSize: 14, color: colors.accentBright, fontWeight: '700' },
  hint: { flex: 1, color: colors.textSecondary, fontSize: 12 },
  values: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm, paddingVertical: spacing.md },
  cell: { width: '33.33%', paddingRight: 5, gap: 2 },
  label: { fontSize: 11, fontWeight: '600', color: colors.textSecondary },
  value: { fontSize: 14, fontWeight: '700', fontFamily: fontMono, color: colors.text },
});
