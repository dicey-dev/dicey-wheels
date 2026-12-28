import { memo, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMetricValue } from '@/components/map/heatmapUtils';
import { convertSpeed, formatDuration, speedUnitLabel } from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { heading, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';
import type { Moment } from './moments';

/** Peaks and starred highlights; each one jumps the map and both timeline traces to its sample. */
export const RideHighlights = memo(function RideHighlights({ samples, peaks, units, activeIndex, onSelect }: {
  samples: TelemetrySample[];
  peaks: Moment[];
  units: UnitSystem;
  activeIndex: number | null;
  onSelect: (moment: Moment) => void;
}) {
  const highlights = useMemo<Moment[]>(() => samples.flatMap((sample, index) => {
    if (!sample.isHighlight) return [];
    const kmh = getMetricValue(sample, 'speed');
    return [{
      key: `highlight-${index}`,
      label: formatDuration(sample.elapsedMs),
      value: kmh === null ? 'Highlight' : `${Math.round(convertSpeed(kmh, units))} ${speedUnitLabel(units)}`,
      icon: 'star' as const,
      color: colors.gold,
      index,
    }];
  }), [samples, units]);

  return (
    <>
      {peaks.length > 0 && (
        <MomentRow title="Peak moments" moments={peaks} activeIndex={activeIndex} onSelect={onSelect} />
      )}
      {highlights.length > 0 && (
        <MomentRow title="Highlights" moments={highlights} activeIndex={activeIndex} onSelect={onSelect} />
      )}
    </>
  );
});

function MomentRow({ title, moments, activeIndex, onSelect }: {
  title: string;
  moments: Moment[];
  activeIndex: number | null;
  onSelect: (moment: Moment) => void;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.title} accessibilityRole="header">{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed}
        contentContainerStyle={styles.row}>
        {moments.map(moment => {
          const selected = moment.index === activeIndex;
          return (
            <Pressable key={moment.key} accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={`${moment.label}, ${moment.value}`}
              accessibilityHint="Shows this moment on the map and timeline"
              onPress={() => onSelect(moment)}
              style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.pressed]}>
              <Ionicons name={moment.icon} size={18} color={moment.color} />
              <View>
                <Text style={styles.label}>{moment.label}</Text>
                <Text style={styles.value}>{moment.value}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  title: { ...heading, fontSize: 16 },
  bleed: { marginHorizontal: -spacing.lg },
  row: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.lg,
    borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  selected: { borderColor: colors.accent, backgroundColor: colors.accentMuted },
  pressed: { opacity: 0.7 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  value: { ...numeral, fontSize: 15 },
});
