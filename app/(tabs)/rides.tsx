import { memo, useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { RoutePreview } from '@/components/rides/RoutePreview';
import {
  convertDistance, convertElevation, convertSpeed, distanceUnitLabel, elevationUnitLabel,
  formatDuration, speedUnitLabel,
} from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import type { RideSummary, UnitSystem } from '@/types';

function Metric({ label, value, unit, large, accent }: {
  label: string;
  value: string;
  unit?: string;
  large?: boolean;
  accent?: boolean;
}) {
  return (
    <View style={styles.metric}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, large && styles.large, accent && styles.accent]}
        adjustsFontSizeToFit numberOfLines={1}>
        {value}{unit && <Text style={styles.unit}> {unit}</Text>}
      </Text>
    </View>
  );
}

function RideCard({ ride, units }: { ride: RideSummary; units: UnitSystem }) {
  const { stats } = ride;
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Open ride analytics"
      onPress={() => router.push(`/ride/${ride.id}`)}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.title} numberOfLines={2}>{ride.title}</Text>
          <Text style={styles.date}>{rideDate(ride.startedAt)}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.accentBright} />
      </View>
      <RideBadges ride={ride} />
      <View style={styles.row}>
        <RoutePreview route={ride.routePreview} />
        <View style={styles.featured}>
          <Metric large accent label="Distance" value={convertDistance(stats.distanceKm, units).toFixed(2)}
            unit={distanceUnitLabel(units)} />
          <Metric large label="Duration" value={formatDuration(stats.durationMs)} />
        </View>
      </View>
      <View style={[styles.row, styles.rule]}>
        <Metric label="Avg speed" value={convertSpeed(stats.avgSpeedKmh, units).toFixed(1)} unit={speedUnitLabel(units)} />
        <Metric label="Top speed" value={convertSpeed(stats.topSpeedKmh, units).toFixed(1)} unit={speedUnitLabel(units)} />
        <Metric label="Elev. gain" value={`+${convertElevation(stats.elevationGainM, units).toFixed(0)}`}
          unit={elevationUnitLabel(units)} />
      </View>
      <View style={styles.row}>
        <Metric label="Peak accel" value={`+${stats.maxAccelMs2.toFixed(1)}`} unit="m/s²" />
        <Metric label="Peak brake" value={`-${stats.maxDecelMs2.toFixed(1)}`} unit="m/s²" />
      </View>
    </Pressable>
  );
}

function EmptyHistory() {
  return (
    <View style={styles.empty}>
      <Ionicons name="trail-sign-outline" size={48} color={colors.accent} />
      <Text style={styles.title}>No saved rides yet</Text>
      <Text style={styles.body}>Finish a ride to see its route and telemetry here.</Text>
      <Pressable style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        accessibilityRole="button" onPress={() => router.navigate('/')}>
        <Ionicons name="radio-button-on" color={colors.bg} size={20} />
        <Text style={styles.buttonLabel}>Start a ride</Text>
      </Pressable>
    </View>
  );
}

const History = memo(function History({ rides, units, loading, refresh }: {
  rides: RideSummary[];
  units: UnitSystem;
  loading: boolean;
  refresh: () => Promise<void>;
}) {
  // A pull to refresh can also return the recorder's open database row.
  const saved = useMemo(() => rides.filter(ride => ride.endedAt !== null), [rides]);
  const distance = saved.reduce((sum, ride) => sum + ride.stats.distanceKm, 0);
  const time = saved.reduce((sum, ride) => sum + ride.stats.durationMs, 0);
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <FlatList data={saved} keyExtractor={ride => ride.id} contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={loading && saved.length > 0} onRefresh={refresh}
          colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.row}>
              <Text accessibilityRole="header" style={styles.heading}>Rides</Text>
              <Text style={styles.count}>{saved.length} {saved.length === 1 ? 'ride' : 'rides'}</Text>
            </View>
            <View style={styles.row}>
              <Metric label="Total distance" large accent value={convertDistance(distance, units).toFixed(2)}
                unit={distanceUnitLabel(units)} />
              <Metric label="Ride time" large value={formatDuration(time)} />
            </View>
          </View>
        }
        renderItem={({ item }) => <RideCard ride={item} units={units} />}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.accent} /> : <EmptyHistory />}
      />
    </SafeAreaView>
  );
});

export default function RidesScreen() {
  const { rides, settings, ridesLoading, refreshRides } = useAppState();
  return <History rides={rides} units={settings.unitSystem} loading={ridesLoading} refresh={refreshRides} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  list: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg, gap: spacing.lg, paddingBottom: 40 },
  header: { gap: spacing.lg, paddingBottom: spacing.xs },
  heading: { fontSize: 34, letterSpacing: -1, fontWeight: '800', color: colors.text },
  count: { fontSize: 14, color: colors.textSecondary, fontFamily: fontMono },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  card: {
    backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radii.lg,
    padding: spacing.lg, gap: spacing.md,
  },
  title: { color: colors.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  date: { color: colors.textSecondary, fontSize: 13, marginTop: 4 },
  featured: { flex: 1, gap: spacing.lg, paddingLeft: spacing.sm },
  rule: { borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md },
  metric: { flexGrow: 1, flexBasis: 'auto', flexShrink: 1, gap: 3 },
  label: { color: colors.textSecondary, fontWeight: '700', fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' },
  value: { color: colors.text, fontFamily: fontMono, fontWeight: '700', fontSize: 16, fontVariant: ['tabular-nums'] },
  large: { fontSize: 25, letterSpacing: -1 },
  accent: { color: colors.accentBright },
  unit: { fontSize: 12, color: colors.textSecondary, letterSpacing: 0 },
  empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.md, marginTop: spacing.xxl },
  body: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  button: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md,
    minHeight: 52, backgroundColor: colors.accent, paddingHorizontal: spacing.xxl, borderRadius: radii.md,
  },
  buttonLabel: { color: colors.bg, fontWeight: '800', fontSize: 16 },
  pressed: { opacity: 0.72 },
});
