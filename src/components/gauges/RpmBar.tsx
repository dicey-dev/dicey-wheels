import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/theme/colors';
import { numeral } from '@/theme/typography';

/** Horizontal rev bar. The whole bar turns red at the shift point so it reads peripherally. */
export const RpmBar = React.memo(function RpmBar({
  rpm,
  shiftRpm,
  maxRpm,
}: {
  rpm: number | null;
  shiftRpm: number;
  maxRpm: number;
}) {
  const shifting = rpm !== null && rpm >= shiftRpm;
  const fill = Math.max(0, Math.min(1, (rpm ?? 0) / maxRpm));
  const zone = Math.min(1, shiftRpm / maxRpm);
  const value = rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US');
  return (
    <View style={styles.row} accessible accessibilityLabel={`Engine speed ${value} RPM`}>
      <View style={styles.track}>
        <View style={[styles.zone, { left: `${zone * 100}%` }]} />
        <View
          style={[
            styles.fill,
            { width: `${fill * 100}%`, backgroundColor: shifting ? colors.red : colors.accent },
          ]}
        />
      </View>
      <Text style={[styles.value, shifting && styles.shift]} maxFontSizeMultiplier={1.2}>
        {shifting ? 'SHIFT' : value}
        {shifting ? null : <Text style={styles.unit}> rpm</Text>}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  track: {
    flex: 1,
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: colors.surfaceHighlight,
  },
  zone: { position: 'absolute', top: 0, bottom: 0, right: 0, backgroundColor: colors.redMuted },
  fill: { height: '100%', borderRadius: 5 },
  value: { ...numeral, fontSize: 14, minWidth: 82, textAlign: 'right' },
  shift: { color: colors.red, letterSpacing: 1 },
  unit: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
});
