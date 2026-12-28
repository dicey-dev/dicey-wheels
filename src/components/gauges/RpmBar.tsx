import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '@/theme/colors';

/** Thin rev bar: cyan up to the red band, red inside it. Pair it with a printed RPM value. */
export const RpmBar = React.memo(function RpmBar({
  rpm,
  redZoneRpm,
  redlineRpm,
  height = 6,
}: {
  rpm: number | null;
  redZoneRpm: number;
  redlineRpm: number;
  height?: number;
}) {
  const share = (value: number) => Math.max(0, Math.min(1, value / redlineRpm)) * 100;
  const zone = share(redZoneRpm);
  const fill = share(rpm ?? 0);
  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2 }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <View style={[styles.segment, styles.zone, { left: `${zone}%`, right: 0 }]} />
      <View style={[styles.segment, styles.fill, { left: 0, width: `${Math.min(fill, zone)}%` }]} />
      {fill > zone && (
        <View style={[styles.segment, styles.red, { left: `${zone}%`, width: `${fill - zone}%` }]} />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  track: { alignSelf: 'stretch', overflow: 'hidden', backgroundColor: colors.surfaceHighlight },
  segment: { position: 'absolute', top: 0, bottom: 0 },
  zone: { backgroundColor: 'rgba(244, 63, 94, 0.35)' },
  fill: { backgroundColor: colors.accent },
  red: { backgroundColor: colors.red },
});
