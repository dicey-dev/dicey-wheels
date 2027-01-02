import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { colors, spacing } from '@/theme/colors';
import { fonts, label as labelText, numeral } from '@/theme/typography';

export interface Metric {
  label: string;
  value: string;
  unit?: string;
  color?: string;
}

export interface MetricStripProps {
  metrics: Metric[];
  /** Cells per row. Defaults to one row. */
  columns?: number;
  size?: 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}

/** Related numbers in one panel, separated by hairlines instead of individual boxes. */
export const MetricStrip: React.FC<MetricStripProps> = ({
  metrics,
  columns = metrics.length,
  size = 'md',
  style,
}) => {
  const rows: Metric[][] = [];
  for (let i = 0; i < metrics.length; i += columns) rows.push(metrics.slice(i, i + columns));
  return (
    <View style={style}>
      {rows.map((row, rowIndex) => (
        <View key={row[0].label} style={[styles.row, rowIndex > 0 && styles.nextRow]}>
          {row.map(({ label, value, unit, color }, index) => (
            <View
              key={label}
              accessible
              accessibilityLabel={`${label} ${value} ${unit ?? ''}`}
              style={[styles.cell, index > 0 && styles.nextCell]}
            >
              <Text style={styles.label} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                {label}
              </Text>
              <Text
                style={[styles.value, size === 'lg' && styles.valueLg, color ? { color } : null, value === '—' && styles.missing]}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
              >
                {value}
                {unit && value !== '—' ? <Text style={styles.unit}> {unit}</Text> : null}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  nextRow: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cell: { flex: 1, minWidth: 0, gap: 3 },
  nextCell: {
    marginLeft: spacing.md,
    paddingLeft: spacing.md,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  label: labelText,
  value: { ...numeral, fontSize: 17 },
  valueLg: { fontSize: 22 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textMuted, fontSize: 12, fontFamily: fonts.medium },
});
