import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { highlightMarkers } from '@/components/charts/chartMath';
import { tapHaptic } from '@/components/live/shared';
import { convertDistance, distanceUnitLabel } from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';

/** The rider's starred moments by distance. Each chip jumps the map and the chart to its sample. */
export const RideHighlights = memo(function RideHighlights({ samples, units, activeIndex, onSelect }: {
  samples: TelemetrySample[];
  units: UnitSystem;
  activeIndex: number | null;
  onSelect: (index: number) => void;
}) {
  const [open, setOpen] = useState(true);
  const markers = useMemo(() => highlightMarkers(samples), [samples]);
  if (!markers.length) return null;
  return (
    <View style={styles.line}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={`Highlights, ${markers.length}`} style={styles.title}
        onPress={() => { tapHaptic(); setOpen((current) => !current); }}>
        <Text style={styles.name}>Highlights</Text>
        <Ionicons name="star" size={12} color={colors.gold} />
        <Text style={styles.count}>{markers.length}</Text>
        <Ionicons name={open ? 'chevron-back' : 'chevron-forward'} size={13} color={colors.textMuted} />
      </Pressable>
      {open && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.row}>
          {markers.map(({ index, distanceKm }, order) => {
            const selected = index === activeIndex;
            const text = `${convertDistance(distanceKm, units).toFixed(1)} ${distanceUnitLabel(units)}`;
            return (
              <Pressable key={index} accessibilityRole="button" accessibilityState={{ selected }} hitSlop={{ top: 6, bottom: 6 }}
                accessibilityLabel={`Highlight ${order + 1}, at ${text}`}
                accessibilityHint="Shows this moment on the map and chart" onPress={() => onSelect(index)}
                style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.pressed]}>
                <Text style={[styles.value, selected && styles.valueSelected]}>{text}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm },
  title: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48 },
  name: { color: colors.text, fontFamily: fonts.medium, fontSize: 14 },
  count: { ...numeral, fontSize: 14 },
  // Runs to the screen edge, so a cut chip shows there is more.
  scroll: { flex: 1, marginRight: -spacing.lg },
  row: { gap: 6, paddingRight: spacing.lg, alignItems: 'center' },
  chip: {
    minHeight: 34, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radii.pill, borderWidth: 1,
    borderColor: colors.goldBorder, backgroundColor: colors.goldMuted,
  },
  selected: { borderColor: colors.goldBright, backgroundColor: colors.gold },
  pressed: { opacity: 0.7 },
  value: { ...numeral, color: colors.goldText, fontSize: 13 },
  valueSelected: { color: '#1A1205' },
});
