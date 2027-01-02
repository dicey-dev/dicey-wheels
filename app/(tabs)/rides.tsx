import { memo, useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { MotorcycleIcon } from '@/components/icons/DiceyIcons';
import { ActionButton } from '@/components/live/shared';
import { DARK_TILES } from '@/components/map/staticMap';
import { rideDate, rideDay, SimulatedPill } from '@/components/rides/RideIdentity';
import { FeaturedRouteMap, RouteThumbnail } from '@/components/rides/RoutePreview';
import { StatTray } from '@/components/rides/StatTray';
import { convertDistance, distanceUnitLabel, shortDuration } from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, fonts, heading, label, numeral, screenTitle } from '@/theme/typography';
import type { RideSummary, UnitSystem } from '@/types';

const open = (ride: RideSummary) => router.push(`/ride/${ride.id}`);

function Stars({ count }: { count: number | undefined }) {
  return count ? (
    <View style={styles.stars} accessible accessibilityLabel={`${count} ${count === 1 ? 'highlight' : 'highlights'}`}>
      <Ionicons name="star" size={12} color={colors.gold} />
      <Text style={styles.starCount}>{count}</Text>
    </View>
  ) : null;
}

/** The latest ride, on the roads it was ridden. */
const FeaturedRide = memo(function FeaturedRide({ ride, units }: { ride: RideSummary; units: UnitSystem }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Latest ride, ${ride.title}`}
      accessibilityHint="Opens ride analysis" onPress={() => open(ride)}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <FeaturedRouteMap ride={ride} />
      <View style={styles.identity}>
        <View style={styles.line}>
          <Text style={styles.featureTitle} numberOfLines={1}>{ride.title}</Text>
          <SimulatedPill ride={ride} />
        </View>
        <View style={styles.line}>
          <Text style={styles.date} numberOfLines={1}>{rideDate(ride.startedAt)}</Text>
          <Stars count={ride.stats.highlightCount} />
        </View>
      </View>
      <View style={styles.hairline}>
        <StatTray stats={ride.stats} units={units} />
      </View>
    </Pressable>
  );
});

/** Rows share one container: the first and last ones round its corners. */
const RideRow = memo(function RideRow({ ride, units, first, last }: {
  ride: RideSummary;
  units: UnitSystem;
  first: boolean;
  last: boolean;
}) {
  const { stats } = ride;
  const facts = [
    `${convertDistance(stats.distanceKm, units).toFixed(1)} ${distanceUnitLabel(units)}`,
    shortDuration(stats.durationMs),
  ];
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens ride analysis" onPress={() => open(ride)}
      style={({ pressed }) => [styles.row, first && styles.firstRow, last && styles.lastRow, pressed && styles.rowPressed]}>
      <RouteThumbnail route={ride.routePreview} />
      <View style={styles.flex}>
        <View style={styles.line}>
          <Text style={styles.rowTitle} numberOfLines={1}>{ride.title}</Text>
          <SimulatedPill ride={ride} />
          <Text style={styles.rowDate} numberOfLines={1}>{rideDay(ride.startedAt)}</Text>
        </View>
        <View style={styles.facts}>
          <Text style={styles.fact}>{facts.join('  ·  ')}</Text>
          {!!stats.highlightCount && <Text style={styles.fact}>·</Text>}
          <Stars count={stats.highlightCount} />
        </View>
      </View>
    </Pressable>
  );
});

function EmptyHistory() {
  return (
    <View style={styles.empty}>
      <MotorcycleIcon size={60} color={colors.textMuted} strokeWidth={1.1} />
      <Text style={styles.featureTitle}>No saved rides yet</Text>
      <Text style={styles.emptyText}>Finish a ride to see its route and telemetry here.</Text>
      <ActionButton label="Go to Ride" variant="primary" style={styles.button} onPress={() => router.navigate('/')} />
    </View>
  );
}

/** Lifetime total of real rides. Sample and demo rides never count. */
function Totals({ rides, units }: { rides: RideSummary[]; units: UnitSystem }) {
  const real = rides.filter((ride) => !ride.isSample && !ride.isDemo);
  const km = real.reduce((sum, ride) => sum + ride.stats.distanceKm, 0);
  return (
    <Text style={styles.totals} numberOfLines={1}>
      {real.length
        ? `${real.length} ${real.length === 1 ? 'ride' : 'rides'} · ${Math.round(convertDistance(km, units)).toLocaleString('en-US')} ${distanceUnitLabel(units)}`
        : 'Simulated rides only'}
    </Text>
  );
}

const Logbook = memo(function Logbook({ rides, units, loading, refresh }: {
  rides: RideSummary[];
  units: UnitSystem;
  loading: boolean;
  refresh: () => Promise<void>;
}) {
  // A pull to refresh can also return the recorder's open database row.
  const saved = useMemo(() => rides.filter((ride) => ride.endedAt !== null), [rides]);
  const [latest] = saved;
  const earlier = useMemo(() => saved.slice(1), [saved]);
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <FlatList data={earlier} keyExtractor={(ride) => ride.id} contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading && saved.length > 0} onRefresh={refresh}
          colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surfaceElevated} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={styles.heading}>Rides</Text>
              {saved.length > 0 && <Totals rides={saved} units={units} />}
            </View>
            {latest ? <FeaturedRide ride={latest} units={units} />
              : loading ? <ActivityIndicator color={colors.accent} /> : <EmptyHistory />}
            {earlier.length > 0 && <Text style={styles.section} accessibilityRole="header">Earlier</Text>}
          </View>
        }
        renderItem={({ item, index }) => (
          <RideRow ride={item} units={units} first={index === 0} last={index === earlier.length - 1} />
        )}
        ListFooterComponent={earlier.length > 0 ? <Text style={styles.credit}>{DARK_TILES.attribution}</Text> : null}
      />
    </SafeAreaView>
  );
});

export default function RidesScreen() {
  const { rides, settings, ridesLoading, refreshRides } = useAppState();
  return <Logbook rides={rides} units={settings.unitSystem} loading={ridesLoading} refresh={refreshRides} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  list: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  header: { gap: spacing.md, paddingTop: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md },
  heading: screenTitle,
  totals: { ...numeral, flexShrink: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14 },
  card: {
    borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden',
  },
  identity: { paddingHorizontal: 14, paddingBottom: 12, gap: 2, marginTop: -6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  featureTitle: { ...heading, flex: 1, fontSize: 19, fontFamily: fonts.medium },
  date: { flex: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14, fontVariant: ['tabular-nums'] },
  hairline: { borderTopWidth: 1, borderTopColor: colors.border },
  stars: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  starCount: { ...numeral, color: colors.gold, fontSize: 14 },
  section: { ...label, textTransform: 'none', letterSpacing: 0, fontSize: 14, paddingTop: spacing.sm, paddingBottom: 2 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 13, padding: 10, backgroundColor: colors.surface,
    borderWidth: 1, borderTopWidth: 0, borderColor: colors.border,
  },
  firstRow: { borderTopWidth: 1, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, marginTop: spacing.sm },
  lastRow: { borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg },
  rowPressed: { backgroundColor: colors.surfaceElevated },
  rowTitle: { flexShrink: 1, flexGrow: 1, color: colors.text, fontFamily: fonts.medium, fontSize: 16 },
  rowDate: { flexShrink: 0, color: colors.textMuted, fontFamily: fonts.regular, fontSize: 13, fontVariant: ['tabular-nums'] },
  facts: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 4 },
  fact: { ...numeral, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14 },
  credit: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 10, textAlign: 'right', paddingTop: spacing.sm },
  empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.md, marginTop: spacing.xxl },
  emptyText: { ...body, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  button: { marginTop: spacing.md, paddingHorizontal: spacing.xxxl },
  pressed: { opacity: 0.8 },
});
