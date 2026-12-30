import { memo, useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { MotorcycleIcon } from '@/components/icons/DiceyIcons';
import { ActionButton, type IconName } from '@/components/live/shared';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { RoutePreview } from '@/components/rides/RoutePreview';
import {
  convertDistance, convertSpeed, distanceUnitLabel, formatDuration, speedUnitLabel,
} from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading, numeral, screenTitle } from '@/theme/typography';
import type { RideSummary, UnitSystem } from '@/types';

function Peak({ icon, color, value, unit, label }: {
  icon: IconName;
  color: string;
  value: string;
  unit?: string;
  label: string;
}) {
  return (
    <View style={styles.peak} accessible accessibilityLabel={`${label} ${value} ${unit ?? ''}`}>
      <Ionicons name={icon} size={14} color={color} />
      <Text style={styles.peakValue}>{value}{unit && <Text style={styles.unit}> {unit}</Text>}</Text>
    </View>
  );
}

function RideCard({ ride, units }: { ride: RideSummary; units: UnitSystem }) {
  const { stats } = ride;
  const bike = hasMeasuredObdSpeed(stats);
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens ride analysis"
      onPress={() => router.push(`/ride/${ride.id}`)}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.identity}>
        <Text style={styles.title} numberOfLines={2}>{ride.title}</Text>
        <Text style={styles.date}>{rideDate(ride.startedAt)}</Text>
      </View>
      <RoutePreview route={ride.routePreview} />
      <MetricStrip metrics={[
        { label: 'Distance', value: convertDistance(stats.distanceKm, units).toFixed(1), unit: distanceUnitLabel(units) },
        { label: 'Duration', value: formatDuration(stats.durationMs) },
        {
          label: 'Top speed', unit: speedUnitLabel(units),
          value: bike ? convertSpeed(stats.topSpeedKmh, units).toFixed(0) : '—',
        },
      ]} />
      <View style={styles.peaks}>
        {bike && <Peak icon="arrow-up" color={colors.green} label="Peak acceleration" value={stats.maxAccelG.toFixed(2)} unit="G" />}
        {bike && <Peak icon="arrow-down" color={colors.red} label="Peak braking" value={stats.maxDecelG.toFixed(2)} unit="G" />}
        {stats.avgHeartRateBpm != null && (
          <Peak icon="heart" color={colors.hr} label="Average and maximum heart rate" unit="bpm"
            value={`${stats.avgHeartRateBpm.toFixed(0)} / ${stats.maxHeartRateBpm?.toFixed(0) ?? '—'}`} />
        )}
        {!!stats.highlightCount && (
          <Peak icon="star" color={colors.gold} label="Highlights" value={String(stats.highlightCount)} />
        )}
      </View>
      <RideBadges ride={ride} />
    </Pressable>
  );
}

function EmptyHistory() {
  return (
    <View style={styles.empty}>
      <MotorcycleIcon size={64} color={colors.accent} strokeWidth={1.2} />
      <Text style={styles.title}>No saved rides yet</Text>
      <Text style={styles.body}>Finish a ride to see its route and telemetry here.</Text>
      <ActionButton label="Go to Record" variant="primary" style={styles.button}
        onPress={() => router.navigate('/')} />
    </View>
  );
}

/** Hours read better than a ticking clock once rides add up. */
function totalTime(ms: number): { value: string; unit: string } {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? { value: String(minutes), unit: 'min' } : { value: (minutes / 60).toFixed(1), unit: 'h' };
}

/** Lifetime figures from real rides. Sample and demo rides never count. */
function Totals({ rides, units }: { rides: RideSummary[]; units: UnitSystem }) {
  const real = rides.filter(ride => !ride.isSample && !ride.isDemo);
  if (!real.length) {
    return (
      <Text style={styles.note}>
        Only simulated rides so far. Your totals start with your first real ride.
      </Text>
    );
  }
  const distance = real.reduce((sum, ride) => sum + ride.stats.distanceKm, 0);
  const time = totalTime(real.reduce((sum, ride) => sum + ride.stats.durationMs, 0));
  const withBike = real.filter(ride => hasMeasuredObdSpeed(ride.stats));
  const top = Math.max(0, ...withBike.map(ride => ride.stats.topSpeedKmh));
  return (
    <MetricStrip style={styles.totals} metrics={[
      { label: 'Rides', value: String(real.length) },
      { label: 'Dist', value: convertDistance(distance, units).toFixed(0), unit: distanceUnitLabel(units) },
      { label: 'Top', value: withBike.length ? convertSpeed(top, units).toFixed(0) : '—', unit: speedUnitLabel(units) },
      { label: 'Time', ...time },
    ]} />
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
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <FlatList data={saved} keyExtractor={ride => ride.id} contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={loading && saved.length > 0} onRefresh={refresh}
          colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.heading}>Rides</Text>
            {saved.length > 0 && <Totals rides={saved} units={units} />}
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
  list: {
    width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg, gap: spacing.lg, paddingBottom: 40,
  },
  header: { gap: spacing.lg },
  heading: screenTitle,
  card: {
    backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg, gap: spacing.lg,
  },
  totals: {
    backgroundColor: colors.surface, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
  },
  note: body,
  identity: { gap: 3 },
  title: heading,
  date: { color: colors.textSecondary, fontSize: 13 },
  peaks: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.lg, rowGap: spacing.sm },
  peak: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  peakValue: { ...numeral, fontSize: 13 },
  unit: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.md, marginTop: spacing.xxl },
  body: { ...body, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  button: { marginTop: spacing.md, paddingHorizontal: spacing.xxxl },
  pressed: { opacity: 0.72 },
});
