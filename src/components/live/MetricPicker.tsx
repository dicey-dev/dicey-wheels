import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { getMetricLegend } from '@/components/map/heatmapUtils';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts, label as labelText } from '@/theme/typography';
import type { HeatmapMetric, UnitSystem } from '@/types';
import { BottomSheet, SheetRow } from './BottomSheet';
import { tapHaptic } from './shared';

export const METRIC_LABELS: Record<HeatmapMetric, string> = {
  speed: 'Bike Speed',
  rpm: 'RPM',
  accel: 'Accel / Brake',
  throttle: 'Throttle',
  coolant: 'Coolant',
  elevation: 'Elevation',
  hr: '♥ Heart Rate',
  hrv: 'HRV (RR)',
};
export const BIKE_METRICS: HeatmapMetric[] = ['speed', 'rpm', 'accel', 'throttle', 'coolant'];
export const WATCH_METRICS: HeatmapMetric[] = ['hr', 'hrv'];
export const ALL_METRICS: HeatmapMetric[] = [...BIKE_METRICS, ...WATCH_METRICS];

const LEGEND_WIDTH = 128;

/** What the route is colored by, with its scale. One chip; the choices live in a sheet. */
export const MetricPicker = React.memo(function MetricPicker({
  metric,
  units,
  onChange,
  unavailable,
}: {
  metric: HeatmapMetric;
  units: UnitSystem;
  onChange: (metric: HeatmapMetric) => void;
  /** Metrics that cannot be shown, each with the reason. */
  unavailable?: Partial<Record<HeatmapMetric, string>>;
}) {
  const [open, setOpen] = useState(false);
  const { stops } = getMetricLegend(metric, units);
  const first = stops[0].label;
  const last = stops[stops.length - 1].label;

  const row = (option: HeatmapMetric) => {
    const reason = unavailable?.[option];
    return (
      <SheetRow
        key={option}
        label={METRIC_LABELS[option]}
        detail={
          reason ?? (option === 'hrv' ? 'Measured beat-to-beat intervals, not a score' : undefined)
        }
        color={WATCH_METRICS.includes(option) ? colors.hr : colors.text}
        selected={option === metric}
        disabled={reason !== undefined}
        onPress={() => {
          tapHaptic();
          setOpen(false);
          onChange(option);
        }}
      />
    );
  };

  return (
    <>
      <Pressable
        onPress={() => {
          tapHaptic();
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Route colored by ${METRIC_LABELS[metric]}, ${first} to ${last}`}
        accessibilityHint="Choose another metric"
        style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
      >
        <View style={styles.chipTop}>
          <Text style={styles.chipText} numberOfLines={1} maxFontSizeMultiplier={1.1}>
            {METRIC_LABELS[metric]}
          </Text>
          <Ionicons name="chevron-down" size={14} color={colors.accent} />
        </View>
        <Svg width={LEGEND_WIDTH} height={5}>
          <Defs>
            <LinearGradient id="legend" x1="0" y1="0" x2="1" y2="0">
              {stops.map((stop, i) => (
                <Stop key={i} offset={String(i / (stops.length - 1))} stopColor={stop.color} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width={LEGEND_WIDTH} height={5} rx={2.5} fill="url(#legend)" />
        </Svg>
        <View style={styles.ends}>
          <Text style={styles.endText} maxFontSizeMultiplier={1.1}>
            {first}
          </Text>
          <Text style={styles.endText} maxFontSizeMultiplier={1.1}>
            {last}
          </Text>
        </View>
      </Pressable>

      <BottomSheet visible={open} onClose={() => setOpen(false)} title="Color the route by">
        <View>
          <Text style={styles.group}>Bike</Text>
          {BIKE_METRICS.map(row)}
          <Text style={[styles.group, styles.nextGroup]}>Rider</Text>
          {WATCH_METRICS.map(row)}
        </View>
      </BottomSheet>
    </>
  );
});

const styles = StyleSheet.create({
  chip: {
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.scrim,
  },
  pressed: { opacity: 0.8 },
  chipTop: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  chipText: { color: colors.text, fontSize: 13, fontFamily: fonts.semibold },
  ends: { flexDirection: 'row', justifyContent: 'space-between', width: LEGEND_WIDTH },
  endText: { color: colors.textSecondary, fontSize: 10, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] },
  group: { ...labelText, paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  nextGroup: { paddingTop: spacing.md },
});
