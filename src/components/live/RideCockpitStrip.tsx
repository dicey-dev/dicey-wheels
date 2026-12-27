import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { RpmBar } from '@/components/gauges/RpmBar';
import {
  convertDistance,
  convertSpeed,
  distanceUnitLabel,
  formatDuration,
  formatGear,
  speedUnitLabel,
} from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { label as labelText, numeral } from '@/theme/typography';
import { AppSettings } from '@/types';
import { formatNumber, formatSigned, tachShiftRpm } from './shared';

/** Everything a rider needs at a glance, under the map: speed, gear, revs, G and three totals. */
export const RideCockpitStrip = React.memo(function RideCockpitStrip({
  speedKmh,
  rpm,
  gear,
  accelG,
  durationMs,
  distanceKm,
  topSpeedKmh,
  settings,
}: {
  speedKmh: number;
  rpm: number | null;
  gear: number | null;
  accelG: number;
  durationMs: number;
  distanceKm: number;
  topSpeedKmh: number;
  settings: AppSettings;
}) {
  const units = settings.unitSystem;
  // Sensor noise around zero should not flicker between green and red.
  const force = Math.abs(accelG) < 0.03 ? 0 : accelG;
  return (
    <View style={styles.strip}>
      <View style={styles.hero}>
        <View style={styles.speed} accessible>
          <Text style={styles.speedValue} allowFontScaling={false}>
            {Math.round(convertSpeed(speedKmh, units))}
          </Text>
          <Text style={styles.speedUnit}>{speedUnitLabel(units)}</Text>
        </View>
        <View style={styles.force} accessible>
          <Text style={styles.label}>{force < 0 ? 'Brake' : 'Accel'}</Text>
          <Text
            style={[
              styles.forceValue,
              force !== 0 && { color: force > 0 ? colors.green : colors.red },
            ]}
            maxFontSizeMultiplier={1.2}
          >
            {formatSigned(force, 2)}
            <Text style={styles.forceUnit}> G</Text>
          </Text>
        </View>
        <View style={styles.gear} accessible accessibilityLabel={`Gear ${formatGear(gear)}`}>
          <Text style={styles.gearValue} allowFontScaling={false}>
            {formatGear(gear)}
          </Text>
        </View>
      </View>
      <RpmBar
        rpm={rpm}
        shiftRpm={tachShiftRpm(settings)}
        maxRpm={Math.max(settings.bikeProfile.redlineRpm + 500, 10000)}
      />
      <MetricStrip
        size="lg"
        metrics={[
          { label: 'Time', value: formatDuration(durationMs) },
          {
            label: 'Dist',
            value: formatNumber(convertDistance(distanceKm, units), 1),
            unit: distanceUnitLabel(units),
          },
          {
            label: 'Top',
            value: formatNumber(convertSpeed(topSpeedKmh, units)),
            unit: speedUnitLabel(units),
          },
        ]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  strip: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  speed: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  speedValue: { ...numeral, fontSize: 68, lineHeight: 72, fontWeight: '800', letterSpacing: -3 },
  speedUnit: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
  force: { alignItems: 'flex-end', gap: 3 },
  label: labelText,
  forceValue: { ...numeral, fontSize: 18 },
  forceUnit: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  gear: {
    width: 58,
    height: 58,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentMuted,
  },
  gearValue: { ...numeral, color: colors.accentBright, fontSize: 34, fontWeight: '800' },
});
