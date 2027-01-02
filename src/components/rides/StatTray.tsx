import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { convertDistance, convertSpeed, distanceUnitLabel, shortDuration, speedUnitLabel } from '@/config/bikeProfile';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors, radii } from '@/theme/colors';
import { fonts, label, numeral } from '@/theme/typography';
import type { RideStats, UnitSystem } from '@/types';

/** The three numbers every ride is remembered by. */
export const StatTray = memo(function StatTray({ stats, units, framed = false }: {
  stats: RideStats;
  units: UnitSystem;
  framed?: boolean;
}) {
  const measured = hasMeasuredObdSpeed(stats);
  const cells = [
    { name: 'Dist', value: convertDistance(stats.distanceKm, units).toFixed(1), unit: distanceUnitLabel(units) },
    { name: 'Time', value: shortDuration(stats.durationMs), unit: '' },
    {
      name: 'Top', value: measured ? convertSpeed(stats.topSpeedKmh, units).toFixed(0) : '—',
      unit: measured ? speedUnitLabel(units) : '',
    },
  ];
  return (
    <View style={[styles.tray, framed && styles.framed]}>
      {cells.map(({ name, value, unit }, index) => (
        <View key={name} style={[styles.cell, index > 0 && styles.next]} accessible
          accessibilityLabel={`${name} ${value} ${unit}`}>
          <Text style={styles.label} maxFontSizeMultiplier={1.2}>{name}</Text>
          <Text style={[styles.value, value === '—' && styles.missing]} numberOfLines={1} adjustsFontSizeToFit
            maxFontSizeMultiplier={1.2}>
            {value}{unit ? <Text style={styles.unit}> {unit}</Text> : null}
          </Text>
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  tray: { flexDirection: 'row', paddingVertical: 12 },
  framed: {
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  cell: { flex: 1, paddingLeft: 14, paddingRight: 6, gap: 3 },
  next: { borderLeftWidth: 1, borderLeftColor: colors.border },
  label,
  value: { ...numeral, fontSize: 22 },
  unit: { color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 13 },
  missing: { color: colors.textMuted },
});
