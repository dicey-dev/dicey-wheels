import { StyleSheet, Text, View } from 'react-native';
import { colors, radii } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import type { RideSummary } from '@/types';

const dateTime = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const withYear = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dayWithYear = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const isThisYear = (timestamp: number) => new Date(timestamp).getFullYear() === new Date().getFullYear();

/** Full date and time. The year appears only once it is no longer this one. */
export function rideDate(timestamp: number) {
  return (isThisYear(timestamp) ? dateTime : withYear).format(timestamp);
}

export function rideDay(timestamp: number) {
  return (isThisYear(timestamp) ? day : dayWithYear).format(timestamp);
}

/** Marks anything that was not really ridden. */
export function SimulatedPill({ ride }: { ride: RideSummary }) {
  const text = ride.isSample ? 'Sample' : ride.isDemo ? 'Demo' : null;
  return text ? (
    <View style={styles.pill}>
      <Text style={styles.pillText}>{text}</Text>
    </View>
  ) : null;
}

/** What the ride contains, plus the simulated pill. */
export function RideBadges({ ride }: { ride: RideSummary }) {
  const { stats } = ride;
  const sources = [
    stats.hasObdData ? { label: 'OBD', color: colors.green } : { label: 'Route only', color: colors.textMuted },
    ...(stats.avgHeartRateBpm != null ? [{ label: 'Watch', color: colors.hr }] : []),
  ];
  return (
    <View style={styles.row}>
      {sources.map(({ label, color }) => (
        <View key={label} style={styles.tag}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={styles.label}>{label}</Text>
        </View>
      ))}
      <SimulatedPill ride={ride} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { color: colors.textSecondary, fontSize: 12, fontFamily: fonts.medium },
  pill: {
    paddingHorizontal: 9, paddingVertical: 2, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.paused,
  },
  pillText: { color: colors.paused, fontSize: 11, fontFamily: fonts.semibold },
});
