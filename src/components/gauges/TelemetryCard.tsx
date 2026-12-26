import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fontMono, radii, spacing } from '@/theme/colors';

export interface TelemetryCardProps {
  label: string;
  value: string;
  unit?: string;
  subtitle?: string;
  accentColor?: string;
  warning?: boolean;
  progress?: number | null; // 0..1
  compact?: boolean;
}

export const TelemetryCard: React.FC<TelemetryCardProps> = ({
  label,
  value,
  unit,
  subtitle,
  accentColor = colors.accent,
  warning = false,
  progress = null,
  compact = false,
}) => {
  const effectiveAccent = warning ? colors.red : accentColor;
  return (
    <View
      style={[
        styles.card,
        compact && styles.cardCompact,
        warning && styles.cardWarning,
      ]}
    >
      <Text style={styles.label} numberOfLines={1}>
        {label.toUpperCase()}
      </Text>
      <View style={styles.valueRow}>
        <Text
          style={[
            styles.value,
            compact && styles.valueCompact,
            warning && { color: colors.red },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {value}
        </Text>
        {unit ? <Text style={styles.unit}>{unit}</Text> : null}
      </View>
      {progress !== null && progress !== undefined && (
        <View style={styles.barTrack}>
          <View
            style={[
              styles.barFill,
              {
                width: `${Math.max(0, Math.min(100, progress * 100))}%`,
                backgroundColor: effectiveAccent,
              },
            ]}
          />
        </View>
      )}
      {subtitle ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
};

export interface GForceBarProps {
  accelMs2: number;
  maxAccelMs2?: number;
  maxDecelMs2?: number;
  maxScaleMs2?: number;
}

export const GForceBar: React.FC<GForceBarProps> = ({
  accelMs2,
  maxAccelMs2 = 0,
  maxDecelMs2 = 0,
  maxScaleMs2 = 10,
}) => {
  const clamped = Math.max(-maxScaleMs2, Math.min(maxScaleMs2, accelMs2));
  const pct = (Math.abs(clamped) / maxScaleMs2) * 50;
  const isAccel = clamped >= 0;
  const gVal = accelMs2 / 9.80665;

  return (
    <View style={styles.gContainer}>
      <View style={styles.gHeader}>
        <Text style={[styles.gSideLabel, { color: colors.red }]}>
          BRAKE {maxDecelMs2 > 0 ? `(-${maxDecelMs2.toFixed(1)})` : ''}
        </Text>
        <Text style={styles.gReadout}>
          {accelMs2 >= 0 ? '+' : ''}
          {accelMs2.toFixed(1)} m/s² ({gVal >= 0 ? '+' : ''}
          {gVal.toFixed(2)}G)
        </Text>
        <Text style={[styles.gSideLabel, { color: colors.green }]}>
          {maxAccelMs2 > 0 ? `(+${maxAccelMs2.toFixed(1)}) ` : ''}ACCEL
        </Text>
      </View>
      <View style={styles.gTrack}>
        <View style={styles.gCenterLine} />
        <View
          style={[
            styles.gFill,
            isAccel
              ? {
                  left: '50%',
                  width: `${pct}%`,
                  backgroundColor: colors.green,
                }
              : {
                  right: '50%',
                  width: `${pct}%`,
                  backgroundColor: colors.red,
                },
          ]}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    minWidth: 100,
  },
  cardCompact: {
    padding: spacing.sm + 2,
  },
  cardWarning: {
    borderColor: colors.red,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  label: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 4,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  value: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  valueCompact: {
    fontSize: 18,
  },
  unit: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceHighlight,
    marginTop: 8,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 2,
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 10,
    marginTop: 5,
    fontVariant: ['tabular-nums'],
  },
  gContainer: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  gHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  gSideLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  gReadout: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  gTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surfaceHighlight,
    overflow: 'hidden',
    position: 'relative',
  },
  gCenterLine: {
    position: 'absolute',
    left: '50%',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: colors.textSecondary,
    zIndex: 2,
  },
  gFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
});
