import { StyleSheet, Text, View } from 'react-native';
import { colors, radii } from '@/theme/colors';
import type { RideSummary } from '@/types';

const dateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function rideDate(timestamp: number) {
  return dateTime.format(timestamp);
}

/** What the ride contains, plus an unmissable pill on anything that was not really ridden. */
export function RideBadges({ ride }: { ride: RideSummary }) {
  const { stats } = ride;
  const sources = [
    stats.hasObdData ? { label: 'OBD', color: colors.green } : { label: 'Route only', color: colors.textMuted },
    ...(stats.avgHeartRateBpm != null ? [{ label: 'Watch', color: colors.hr }] : []),
  ];
  const simulated = ride.isSample ? 'Sample' : ride.isDemo ? 'Demo' : null;
  return (
    <View style={styles.row}>
      {sources.map(({ label, color }) => (
        <View key={label} style={styles.tag}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={styles.label}>{label}</Text>
        </View>
      ))}
      {simulated && (
        <View style={styles.pill}>
          <Text style={styles.pillText}>{simulated}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  pill: {
    paddingHorizontal: 9, paddingVertical: 2, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.purple,
  },
  pillText: { color: colors.purple, fontSize: 11, fontWeight: '700' },
});
