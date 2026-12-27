import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/theme/colors';
import { label as labelText, numeral } from '@/theme/typography';

export interface TelemetryCardProps {
  label: string;
  value: string;
  unit?: string;
  subtitle?: string;
  accentColor?: string;
  warning?: boolean;
  progress?: number | null; // 0..1
}

/** One reading. Borderless on purpose: the surrounding group supplies the card. */
export const TelemetryCard: React.FC<TelemetryCardProps> = ({
  label,
  value,
  unit,
  subtitle,
  accentColor = colors.accent,
  warning = false,
  progress = null,
}) => (
  <View style={styles.tile} accessible accessibilityLabel={`${label} ${value} ${unit ?? ''}`}>
    <Text style={styles.label} numberOfLines={1}>
      {label}
    </Text>
    <Text
      style={[styles.value, warning && styles.warning, value === '—' && styles.missing]}
      numberOfLines={1}
      adjustsFontSizeToFit
    >
      {value}
      {unit ? <Text style={styles.unit}> {unit}</Text> : null}
    </Text>
    {progress !== null && (
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              width: `${Math.max(0, Math.min(100, progress * 100))}%`,
              backgroundColor: warning ? colors.red : accentColor,
            },
          ]}
        />
      </View>
    )}
    {subtitle ? (
      <Text style={[styles.subtitle, warning && styles.warning]} numberOfLines={1}>
        {subtitle}
      </Text>
    ) : null}
  </View>
);

export interface GForceBarProps {
  accelMs2: number;
  maxAccelMs2?: number;
  maxDecelMs2?: number;
  maxScaleMs2?: number;
}

const toG = (ms2: number) => ms2 / 9.80665;

/** Braking fills left, acceleration fills right; ride peaks sit under each end. */
export const GForceBar: React.FC<GForceBarProps> = ({
  accelMs2,
  maxAccelMs2 = 0,
  maxDecelMs2 = 0,
  maxScaleMs2 = 10,
}) => {
  const share = Math.min(1, Math.abs(accelMs2) / maxScaleMs2) * 50;
  const accelerating = accelMs2 >= 0;
  const g = toG(accelMs2);
  return (
    <View
      style={styles.g}
      accessible
      accessibilityLabel={`${accelerating ? 'Acceleration' : 'Braking'} ${Math.abs(g).toFixed(2)} G`}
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
          Brake{maxDecelMs2 > 0 ? ` ${toG(maxDecelMs2).toFixed(2)}` : ''}
        </Text>
        <Text style={styles.gValue}>
          {accelerating ? '+' : '−'}
          {Math.abs(g).toFixed(2)} <Text style={styles.unit}>G</Text>
        </Text>
        <Text style={[styles.gSide, styles.gRight]} numberOfLines={1}>
          {maxAccelMs2 > 0 ? `${toG(maxAccelMs2).toFixed(2)} ` : ''}Accel
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  tile: { flex: 1, minWidth: 0, gap: 3 },
  label: labelText,
  value: { ...numeral, fontSize: 20 },
  missing: { color: colors.textMuted },
  warning: { color: colors.red },
  unit: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  track: {
    height: 3,
    borderRadius: 2,
    marginTop: spacing.xs,
    backgroundColor: colors.surfaceHighlight,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: 2 },
  subtitle: { color: colors.textMuted, fontSize: 11 },
  g: { gap: spacing.sm },
  gTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceHighlight,
    overflow: 'hidden',
  },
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
  gSide: { ...labelText, flex: 1 },
  gRight: { textAlign: 'right' },
  gValue: { ...numeral, fontSize: 15 },
});
