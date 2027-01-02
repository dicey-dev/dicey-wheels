import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { RpmBar } from '@/components/gauges/RpmBar';
import {
  convertDistance,
  convertSpeed,
  distanceUnitLabel,
  formatDuration,
  GRAVITY_MS2,
  speedUnitLabel,
} from '@/config/bikeProfile';
import { colors, spacing } from '@/theme/colors';
import { fonts, label as labelText, numeral } from '@/theme/typography';
import { AppSettings } from '@/types';
import { formatNumber, formatSigned, shiftLightRpm } from './shared';

/** Everything a rider needs at a glance, under the map. Only direct bike readings. */
export const RideCockpitStrip = React.memo(function RideCockpitStrip({
  speedKmh,
  rpm,
  accelMs2,
  durationMs,
  distanceKm,
  topSpeedKmh,
  settings,
}: {
  speedKmh: number | null;
  rpm: number | null;
  accelMs2: number | null;
  durationMs: number;
  distanceKm: number;
  topSpeedKmh: number | null;
  settings: AppSettings;
}) {
  const units = settings.unitSystem;
  const { redlineRpm, shiftLightRpm: redZoneRpm } = settings.bikeProfile;
  const shiftAt = shiftLightRpm(settings);
  const shifting = rpm !== null && shiftAt !== null && rpm >= shiftAt;
  // ECU speed moves in whole km/h steps; ignore the jitter around zero.
  const g = accelMs2 === null ? null : accelMs2 / GRAVITY_MS2;
  const force = g !== null && Math.abs(g) < 0.03 ? 0 : g;
  return (
    <View style={styles.strip}>
      <View style={styles.hero}>
        <View style={styles.speed} accessible>
          <Text
            style={[styles.speedValue, speedKmh === null && styles.speedMissing]}
            allowFontScaling={false}
          >
            {speedKmh === null ? '—' : Math.round(convertSpeed(speedKmh, units))}
          </Text>
          <Text style={styles.speedUnit}>{speedUnitLabel(units)}</Text>
        </View>
        <View style={styles.reading} accessible>
          <Text style={styles.label}>RPM</Text>
          <Text
            style={[styles.value, rpm === null && styles.missing, shifting && { color: colors.red }]}
            maxFontSizeMultiplier={1.2}
          >
            {shifting ? 'SHIFT' : rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US')}
          </Text>
        </View>
        <View style={[styles.reading, styles.force]} accessible>
          <Text style={styles.label}>{force !== null && force < 0 ? 'Brake' : 'Accel'}</Text>
          <Text
            style={[
              styles.value,
              force === null && styles.missing,
              force !== null && force !== 0 && { color: force > 0 ? colors.green : colors.red },
            ]}
            maxFontSizeMultiplier={1.2}
          >
            {formatSigned(force, 2)}
            {force === null ? null : <Text style={styles.unit}> G</Text>}
          </Text>
        </View>
      </View>
      <RpmBar rpm={rpm} redZoneRpm={redZoneRpm} redlineRpm={redlineRpm} />
      <MetricStrip
        metrics={[
          { label: 'Time', value: formatDuration(durationMs) },
          {
            label: 'Distance',
            value: formatNumber(convertDistance(distanceKm, units), 1),
            unit: distanceUnitLabel(units),
          },
          {
            label: 'Top speed',
            value: formatNumber(topSpeedKmh === null ? null : convertSpeed(topSpeedKmh, units)),
            unit: speedUnitLabel(units),
          },
        ]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  strip: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  speed: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  speedValue: { ...numeral, fontSize: 60, lineHeight: 64, fontFamily: fonts.semibold, letterSpacing: -2 },
  speedUnit: { color: colors.textSecondary, fontSize: 14, fontFamily: fonts.medium },
  speedMissing: { color: colors.textMuted, fontSize: 34, fontFamily: fonts.medium },
  missing: { color: colors.textMuted },
  reading: { alignItems: 'flex-end', gap: 2, minWidth: 62 },
  force: { minWidth: 76 },
  label: labelText,
  value: { ...numeral, fontSize: 21 },
  unit: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.medium },
});
