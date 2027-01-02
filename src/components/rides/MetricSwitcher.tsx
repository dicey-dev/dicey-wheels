import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RIDE_METRICS, type RideMetric } from '@/components/charts/rideMetrics';
import { tapHaptic } from '@/components/live/shared';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';

/** A fraction over five, so the cut sixth cell shows that the row scrolls. */
const VISIBLE = 5.35;

/** One recessed switch for the whole analysis: route colours and chart always show the same channel. */
export const MetricSwitcher = memo(function MetricSwitcher({ metric, recorded, onChange }: {
  metric: RideMetric;
  recorded: ReadonlySet<RideMetric>;
  onChange: (metric: RideMetric) => void;
}) {
  const [width, setWidth] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const options = RIDE_METRICS.filter(({ value }) => recorded.has(value));
  const cell = (width - 6) / (options.length > 5 ? VISIBLE : Math.max(1, options.length));
  const selected = options.findIndex(({ value }) => value === metric);

  // A metric can also be chosen by tapping a peak further down the page.
  useEffect(() => {
    if (width && selected >= 0) scroll.current?.scrollTo({ x: Math.max(0, (selected - 2) * cell), animated: true });
  }, [selected, cell, width]);

  if (options.length < 2) return null;
  return (
    <View style={styles.well} accessibilityRole="tablist" accessibilityLabel="Channel on map and chart"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width - 2)}>
      <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {width > 0 && options.map(({ value, label }, index) => (
          <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: index === selected }}
            onPress={() => { if (index !== selected) { tapHaptic(); onChange(value); } }}
            style={[styles.cell, { width: cell }, index === selected && styles.on]}>
            <Text style={[styles.text, index === selected && styles.textOn]} numberOfLines={1}
              maxFontSizeMultiplier={1.1}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  well: {
    height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: '#0A0C0F',
    overflow: 'hidden',
  },
  row: { padding: 3 },
  cell: { height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: colors.surfaceHighlight },
  text: { color: colors.textMuted, fontFamily: fonts.medium, fontSize: 13.5 },
  textOn: { color: colors.text, fontFamily: fonts.semibold },
});
