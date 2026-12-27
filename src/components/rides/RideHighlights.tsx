import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { convertSpeed, formatDuration, speedUnitLabel } from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { heading, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';

/** Moments the rider starred; each one jumps to its point on the map and chart. */
export const RideHighlights = memo(function RideHighlights({ samples, units, onSelect }: {
  samples: TelemetrySample[];
  units: UnitSystem;
  onSelect: (index: number) => void;
}) {
  const marks = useMemo(
    () => samples.flatMap((sample, index) => sample.isHighlight ? [{ sample, index }] : []),
    [samples],
  );
  if (!marks.length) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.title}>Highlights</Text>
      <View style={styles.card}>
        {marks.map(({ sample, index }, row) => (
          <Pressable key={index} accessibilityRole="button" accessibilityHint="Show this moment on the map"
            onPress={() => onSelect(index)}
            style={({ pressed }) => [styles.row, row > 0 && styles.nextRow, pressed && styles.pressed]}>
            <Ionicons name="star" size={16} color={colors.gold} />
            <Text style={styles.time}>{formatDuration(sample.elapsedMs)}</Text>
            <Text style={styles.speed}>
              {convertSpeed(sample.speedKmh, units).toFixed(0)} {speedUnitLabel(units)}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Pressable>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  title: heading,
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, paddingHorizontal: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 50 },
  nextRow: { borderTopWidth: 1, borderTopColor: colors.border },
  time: { ...numeral, fontSize: 15, flex: 1 },
  speed: { ...numeral, color: colors.textSecondary, fontSize: 13 },
  pressed: { opacity: 0.6 },
});
