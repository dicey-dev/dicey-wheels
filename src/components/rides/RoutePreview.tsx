import { memo, useEffect, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { buildMapPoints } from '@/components/map/heatmapUtils';
import { type StaticRoutePoint, StaticRouteMap } from '@/components/map/StaticRouteMap';
import { rideRepository } from '@/storage/rideRepository';
import { hasMeasuredObdSpeed } from '@/telemetry/rideStats';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import type { RideSummary } from '@/types';

const THUMB = 56;
const FEATURE_HEIGHT = 196;
/** Enough to follow every hairpin at card size without drawing thousands of lines. */
const FEATURE_POINTS = 200;

function previewPoints(route: RideSummary['routePreview']): StaticRoutePoint[] {
  return route.map(([lat, lon]) => ({ lat, lon, color: colors.accent }));
}

/** Rounded-square cut of the real map for a row in the log. */
export const RouteThumbnail = memo(function RouteThumbnail({ route }: { route: RideSummary['routePreview'] }) {
  const points = useMemo(() => previewPoints(route), [route]);
  return (
    <View style={styles.thumb}>
      {points.length ? <StaticRouteMap points={points} width={THUMB} height={THUMB} stroke={2} compact />
        : <Ionicons name="navigate-outline" size={18} color={colors.textMuted} />}
    </View>
  );
});

/**
 * Wide map of the latest ride, coloured by speed. The plain route shows at once; speed colours and
 * stars follow when the samples have loaded.
 */
export const FeaturedRouteMap = memo(function FeaturedRouteMap({ ride }: { ride: RideSummary }) {
  const [width, setWidth] = useState(0);
  const [heat, setHeat] = useState<{ id: string; points: StaticRoutePoint[] } | null>(null);
  const fallback = useMemo(() => previewPoints(ride.routePreview), [ride.routePreview]);

  useEffect(() => {
    let current = true;
    rideRepository.getRideDetail(ride.id)
      .then((detail) => {
        if (!current || !detail) return;
        const measured = hasMeasuredObdSpeed(detail.stats);
        setHeat({
          id: ride.id,
          points: buildMapPoints(detail.samples, 'speed', FEATURE_POINTS).map((p) => ({
            lat: p.lat, lon: p.lng, color: measured ? p.color : colors.accent, segment: p.segment, highlight: p.highlight,
          })),
        });
      })
      .catch(() => {});
    return () => { current = false; };
  }, [ride.id]);

  const points = heat?.id === ride.id && heat.points.length ? heat.points : fallback;
  if (!points.length) {
    return (
      <View style={styles.empty}>
        <Text style={styles.caption}>No route recorded</Text>
      </View>
    );
  }
  return (
    <View style={styles.feature}
      onLayout={(event: LayoutChangeEvent) => setWidth(Math.round(event.nativeEvent.layout.width))}>
      {width > 0 && (
        <StaticRouteMap points={points} width={width} height={FEATURE_HEIGHT} fade={colors.surface}
          insets={{ top: 26, bottom: 44, left: 34, right: 34 }} />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  thumb: {
    width: THUMB, height: THUMB, borderRadius: 11, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#0A0C0F', borderWidth: 1, borderColor: colors.border,
  },
  feature: { height: FEATURE_HEIGHT, backgroundColor: '#0A0C0F' },
  empty: { height: 72, alignItems: 'center', justifyContent: 'center' },
  caption: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
});
