import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/theme/colors';
import type { RideSummary } from '@/types';

const dateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function rideDate(timestamp: number) {
  return dateTime.format(timestamp);
}

/** Where the ride's data came from, as one quiet line. */
export function RideBadges({ ride }: { ride: RideSummary }) {
  const tags = [
    ride.isSample && { label: 'Sample', color: colors.gold },
    ride.isDemo && { label: 'Demo', color: colors.cyan },
    ride.stats.hasObdData ? { label: 'OBD-II', color: colors.green } : { label: 'GPS only', color: colors.textMuted },
  ].filter(tag => tag !== false);
  return (
    <View style={styles.row}>
      {tags.map(({ label, color }) => (
        <View key={label} style={styles.tag}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={styles.label}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
});
