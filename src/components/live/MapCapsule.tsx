import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { convertSpeed, formatGear, speedUnitLabel } from '@/config/bikeProfile';
import { dialMaxThousands, redZoneStartRpm } from '@/components/gauges/dialMath';
import { colors, radii, RIDE_MARGIN } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';
import type { UnitSystem } from '@/types';

/** The dial's readings in one strip, as wide as the dock, for riding with the map open. */
export const MapCapsule = memo(function MapCapsule({
  speedKmh, rpm, gear, redlineRpm, shiftLightRpm, units,
}: {
  speedKmh: number | null;
  rpm: number | null;
  gear: number | null;
  redlineRpm: number;
  shiftLightRpm: number | null;
  units: UnitSystem;
}) {
  const maxRpm = dialMaxThousands(redlineRpm) * 1000;
  const fill = rpm === null ? 0 : Math.max(0, Math.min(1, rpm / maxRpm));
  const hot = rpm !== null && shiftLightRpm !== null && rpm >= shiftLightRpm;
  const speed = speedKmh === null ? '—' : String(Math.round(convertSpeed(speedKmh, units)));
  const unit = speedUnitLabel(units);
  const rpmText = rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US');
  return (
    <View style={styles.capsule} accessible
      accessibilityLabel={`Speed ${speed} ${unit}, engine ${rpmText} rpm, gear ${gear ?? 'unknown'}`}>
      <View style={styles.speed}>
        <Text style={styles.speedText} allowFontScaling={false}>
          {speed}<Text style={styles.unit}> {unit}</Text>
        </Text>
      </View>
      <View style={styles.divider} />
      <View style={styles.engine}>
        <Text style={styles.rpm} allowFontScaling={false}>{rpmText}<Text style={styles.unit}> rpm</Text></Text>
        <View style={styles.track}>
          <View style={[styles.redZone, { left: `${(redZoneStartRpm(redlineRpm) / maxRpm) * 100}%` }]} />
          <View style={[styles.bar, { width: `${fill * 100}%` }, hot && styles.hot]} />
        </View>
      </View>
      <View style={styles.divider} />
      <Text style={[styles.gear, gear === null && styles.noGear]} allowFontScaling={false}>{formatGear(gear)}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  capsule: {
    flexDirection: 'row', alignItems: 'center', height: 64, marginHorizontal: RIDE_MARGIN,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.edge, backgroundColor: 'rgba(14, 17, 21, 0.95)',
  },
  speed: { flex: 1.25, paddingLeft: 18 },
  speedText: { ...numeral, fontSize: 40, letterSpacing: -1, includeFontPadding: false },
  unit: { color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 13, letterSpacing: 0 },
  divider: { width: 1, height: 32, backgroundColor: colors.edge },
  engine: { flex: 1.15, paddingHorizontal: 15, gap: 8 },
  rpm: { ...numeral, fontSize: 18, includeFontPadding: false },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  redZone: { position: 'absolute', top: 0, bottom: 0, right: 0, backgroundColor: '#4A1D22' },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
  hot: { backgroundColor: colors.red },
  gear: { ...numeral, width: 58, textAlign: 'center', fontSize: 32, includeFontPadding: false },
  noGear: { color: colors.textMuted },
});
