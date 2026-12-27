import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import { HeartRateZone } from '@/types';
import { heartRateZoneColor } from './LiveStatusBar';
import { formatNumber } from './shared';

const ZONES: HeartRateZone[] = [1, 2, 3, 4, 5];

/** Watch readings: heart rate, training zone and watch battery. `inset` drops the card surface. */
export const RiderCard: React.FC<{ inset?: boolean }> = ({ inset = false }) => {
  const { watchDevice, heartRateBpm, heartRateZone, watchBatteryPct } = useAppState();
  const color = heartRateZoneColor(heartRateZone);
  return (
    <View style={[styles.content, !inset && styles.card]}>
      <View style={styles.row}>
        <Ionicons name="heart" size={22} color={heartRateBpm === null ? colors.textMuted : color} />
        <Text
          style={styles.bpm}
          accessibilityLabel={`Heart rate ${formatNumber(heartRateBpm)} beats per minute`}
        >
          {formatNumber(heartRateBpm)}
          <Text style={styles.unit}> bpm</Text>
        </Text>
        <View style={styles.watch}>
          <Text style={styles.name} numberOfLines={1}>
            {watchDevice?.name ?? 'Watch'}
          </Text>
          {watchBatteryPct !== null && (
            <Text style={styles.battery}>Battery {Math.round(watchBatteryPct)}%</Text>
          )}
        </View>
      </View>
      <View
        style={styles.zones}
        accessible
        accessibilityLabel={heartRateZone ? `Zone ${heartRateZone} of 5` : 'Zone unknown'}
      >
        {ZONES.map((zone) => (
          <View key={zone} style={styles.zone}>
            <View
              style={[styles.zoneBar, zone === heartRateZone && { backgroundColor: color }]}
            />
            <Text style={[styles.zoneText, zone === heartRateZone && { color }]}>Z{zone}</Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  bpm: { ...numeral, fontSize: 30 },
  unit: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  watch: { flex: 1, alignItems: 'flex-end' },
  name: { color: colors.text, fontSize: 13, fontWeight: '600' },
  battery: { ...body, fontSize: 12 },
  zones: { flexDirection: 'row', gap: spacing.xs },
  zone: { flex: 1, gap: spacing.xs, alignItems: 'center' },
  zoneBar: {
    alignSelf: 'stretch',
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.surfaceHighlight,
  },
  zoneText: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
});
