import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import { HeartRateZone } from '@/types';
import { formatNumber } from './shared';

const ZONES: HeartRateZone[] = [1, 2, 3, 4, 5];
const ZONE_COLORS: Record<HeartRateZone, string> = {
  1: colors.textSecondary,
  2: colors.cyan,
  3: colors.green,
  4: colors.amber,
  5: colors.red,
};

/** Watch readings: heart rate, training zone, measured RR interval and watch battery. */
export const RiderCard: React.FC = () => {
  const { watchState, watchDevice, heartRateBpm, heartRateZone, hrvRrMs, hasRrData, watchBatteryPct } =
    useAppState();
  if (watchState !== 'connected') {
    return (
      <Text style={styles.note}>
        No watch connected. Start a heart-rate broadcaster on your Galaxy Watch, then connect it in
        Garage.
      </Text>
    );
  }
  const zoneColor = heartRateZone ? ZONE_COLORS[heartRateZone] : colors.textSecondary;
  return (
    <View style={styles.content}>
      <View style={styles.row}>
        <View style={styles.reading} accessible>
          <Ionicons name="heart" size={20} color={heartRateBpm === null ? colors.textMuted : colors.hr} />
          <Text style={[styles.value, heartRateBpm === null && styles.missing]}>
            {formatNumber(heartRateBpm)}
            <Text style={styles.unit}> bpm</Text>
          </Text>
        </View>
        <View style={styles.reading} accessible accessibilityLabel={`RR interval ${formatNumber(hrvRrMs)} milliseconds`}>
          <Text style={styles.rrLabel}>RR</Text>
          <Text style={[styles.value, hrvRrMs === null && styles.missing]}>
            {formatNumber(hrvRrMs)}
            <Text style={styles.unit}> ms</Text>
          </Text>
        </View>
      </View>
      <View
        style={styles.zones}
        accessible
        accessibilityLabel={heartRateZone ? `Heart-rate zone ${heartRateZone} of 5` : 'Zone unknown'}
      >
        {ZONES.map((zone) => {
          const current = zone === heartRateZone;
          return (
            <View key={zone} style={styles.zone}>
              <View style={[styles.zoneBar, current && { backgroundColor: zoneColor }]} />
              <Text style={[styles.zoneText, current && styles.zoneCurrent]}>Z{zone}</Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.note}>
        {hasRrData
          ? 'RR is the measured time between beats, not a variability score.'
          : 'RR intervals unavailable. This broadcaster sends BPM only.'}
      </Text>
      <Text style={styles.device} numberOfLines={1}>
        {watchDevice?.name ?? 'Watch'}
        {watchBatteryPct !== null ? ` · Battery ${Math.round(watchBatteryPct)}%` : ''}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.lg },
  reading: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  value: { ...numeral, fontSize: 28 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  rrLabel: { color: colors.purple, fontSize: 14, fontWeight: '800' },
  note: { ...body, fontSize: 12, lineHeight: 18 },
  device: { color: colors.textSecondary, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  zones: { flexDirection: 'row', gap: spacing.xs },
  zone: { flex: 1, gap: spacing.xs, alignItems: 'center' },
  zoneBar: { alignSelf: 'stretch', height: 5, borderRadius: 3, backgroundColor: colors.surfaceHighlight },
  zoneText: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  zoneCurrent: { color: colors.text },
});
