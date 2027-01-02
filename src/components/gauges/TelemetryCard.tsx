import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { GRAVITY_MS2 } from '@/config/bikeProfile';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts, label as labelText, numeral } from '@/theme/typography';

export interface TelemetryCardProps {
  label: string;
  value: string;
  unit?: string;
  subtitle?: string;
  accentColor?: string;
  /** Tints value, bar and subtitle; the subtitle must say what is wrong. */
  alertColor?: string;
  progress?: number | null; // 0..1
  /** Stands on its own card instead of inside a group. */
  boxed?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/** One reading. Borderless inside a group, or `boxed` as a headline tile. */
export const TelemetryCard: React.FC<TelemetryCardProps> = ({
  label,
  value,
  unit,
  subtitle,
  accentColor = colors.accent,
  alertColor,
  progress = null,
  boxed = false,
  style,
  children,
}) => (
  <View
    style={[styles.tile, boxed && styles.boxed, boxed && alertColor ? { borderColor: alertColor } : null, style]}
    accessible
    accessibilityLabel={[label, value, value === '—' ? 'no reading' : unit, subtitle].filter(Boolean).join(' ')}
  >
    <Text style={styles.label} numberOfLines={1}>
      {label}
    </Text>
    <Text
      style={[
        styles.value,
        boxed && styles.valueBoxed,
        alertColor ? { color: alertColor } : null,
        value === '—' && styles.missing,
      ]}
      numberOfLines={1}
      adjustsFontSizeToFit
    >
      {value}
      {unit && value !== '—' ? <Text style={styles.unit}> {unit}</Text> : null}
    </Text>
    {progress !== null && (
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              width: `${Math.max(0, Math.min(100, progress * 100))}%`,
              backgroundColor: alertColor ?? accentColor,
            },
          ]}
        />
      </View>
    )}
    {children}
    {subtitle ? (
      <Text style={[styles.subtitle, alertColor ? { color: alertColor } : null]} numberOfLines={1}>
        {subtitle}
      </Text>
    ) : null}
  </View>
);

export interface GForceBarProps {
  /** Longitudinal only, from successive OBD speeds. Null while OBD speed is unknown. */
  accelMs2: number | null;
  maxAccelMs2?: number;
  maxDecelMs2?: number;
  maxScaleMs2?: number;
}

const toG = (ms2: number) => ms2 / GRAVITY_MS2;

/** Braking fills left, acceleration fills right; ride peaks sit under each end. */
export const GForceBar: React.FC<GForceBarProps> = ({
  accelMs2,
  maxAccelMs2 = 0,
  maxDecelMs2 = 0,
  maxScaleMs2 = 8,
}) => {
  const value = accelMs2 ?? 0;
  const share = Math.min(1, Math.abs(value) / maxScaleMs2) * 50;
  const accelerating = value >= 0;
  const text =
    accelMs2 === null ? '—' : `${accelerating ? '+' : '−'}${Math.abs(toG(value)).toFixed(2)}`;
  return (
    <View
      style={styles.g}
      accessible
      accessibilityLabel={
        accelMs2 === null
          ? 'Acceleration unavailable'
          : `${accelerating ? 'Acceleration' : 'Braking'} ${Math.abs(toG(value)).toFixed(2)} G`
      }
    >
      <View style={styles.gTrack}>
        <View
          style={[
            styles.gFill,
            accelerating
              ? { left: '50%', width: `${share}%`, backgroundColor: colors.green }
              : { right: '50%', width: `${share}%`, backgroundColor: colors.red },
          ]}
        />
        <View style={styles.gCenter} />
      </View>
      <View style={styles.gLabels}>
        <Text style={styles.gSide} numberOfLines={1}>
          Brake
          {maxDecelMs2 > 0 ? <Text style={styles.gPeak}>  max {toG(maxDecelMs2).toFixed(2)}</Text> : null}
        </Text>
        <Text style={[styles.gValue, accelMs2 === null && styles.missing]}>
          {text}
          {accelMs2 === null ? null : <Text style={styles.unit}> G</Text>}
        </Text>
        <Text style={[styles.gSide, styles.gRight]} numberOfLines={1}>
          {maxAccelMs2 > 0 ? <Text style={styles.gPeak}>max {toG(maxAccelMs2).toFixed(2)}  </Text> : null}
          Accel
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  tile: { flex: 1, minWidth: 0, gap: 3 },
  boxed: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  label: labelText,
  value: { ...numeral, fontSize: 20 },
  valueBoxed: { fontSize: 30, letterSpacing: -0.6 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textMuted, fontSize: 13, fontFamily: fonts.medium, letterSpacing: 0 },
  track: {
    height: 4,
    borderRadius: 2,
    marginTop: spacing.xs,
    backgroundColor: colors.surfaceHighlight,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: 2 },
  subtitle: { color: colors.textMuted, fontSize: 12, fontFamily: fonts.medium },
  g: { gap: spacing.sm },
  gTrack: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceHighlight, overflow: 'hidden' },
  gFill: { position: 'absolute', top: 0, bottom: 0 },
  gCenter: {
    position: 'absolute',
    left: '50%',
    marginLeft: -1,
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: colors.text,
  },
  gLabels: { flexDirection: 'row', alignItems: 'center' },
  gSide: { flex: 1, color: colors.textSecondary, fontSize: 12, fontFamily: fonts.medium },
  gPeak: { color: colors.textMuted, fontVariant: ['tabular-nums'] },
  gRight: { textAlign: 'right' },
  gValue: { ...numeral, fontSize: 18 },
});
