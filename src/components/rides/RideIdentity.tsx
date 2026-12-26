import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/theme/colors';
import type { RideSummary } from '@/types';

const dateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function rideDate(timestamp: number) {
  return dateTime.format(timestamp);
}

function Badge({ label, color, backgroundColor }: {
  label: string;
  color: string;
  backgroundColor: string;
}) {
  return <Text style={[styles.badge, { color, backgroundColor }]}>{label}</Text>;
}

export function RideBadges({ ride }: { ride: RideSummary }) {
  return (
    <View style={styles.row}>
      {ride.isSample && <Badge label="SAMPLE" color={colors.gold} backgroundColor={colors.amberMuted} />}
      {ride.isDemo && <Badge label="DEMO" color={colors.cyan} backgroundColor={colors.cyanMuted} />}
      {ride.stats.hasObdData
        ? <Badge label="OBD-II" color={colors.green} backgroundColor={colors.greenMuted} />
        : <Badge label="GPS" color={colors.text} backgroundColor={colors.surfaceHighlight} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: {
    borderRadius: 5, fontSize: 10, fontWeight: '800', letterSpacing: 0.8,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
  },
});
