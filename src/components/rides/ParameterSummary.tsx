import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { convertDistance, convertTemp, distanceUnitLabel, tempUnitLabel } from '@/config/bikeProfile';
import { PID_DEFINITIONS } from '@/obd/pidRegistry';
import { colors, radii, spacing } from '@/theme/colors';
import { label, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';

const pidUnits = new Map(PID_DEFINITIONS.map(pid => [pid.shortName, pid.unit]));
// The sample ride and snapshot fallbacks use descriptive names instead of registry keys.
for (const [name, unit] of Object.entries({
  STFT: '%', LTFT: '%', 'O2 Voltage': 'V', 'Run Time': 's', 'Ambient Temp': '°C', 'Catalyst Temp': '°C',
})) pidUnits.set(name, unit);

type Aggregate = { min: number; max: number; sum: number; count: number; lastText?: string };

function summarize(samples: TelemetrySample[]) {
  const result = new Map<string, Aggregate>();
  for (const { extraPids } of samples) {
    if (!extraPids) continue;
    for (const [name, value] of Object.entries(extraPids)) {
      let entry = result.get(name);
      if (!entry) {
        entry = { min: Infinity, max: -Infinity, sum: 0, count: 0 };
        result.set(name, entry);
      }
      if (typeof value === 'string') {
        entry.lastText = value;
      } else if (Number.isFinite(value)) {
        entry.min = Math.min(entry.min, value);
        entry.max = Math.max(entry.max, value);
        entry.sum += value;
        entry.count++;
      }
    }
  }
  return [...result].sort(([a], [b]) => a.localeCompare(b));
}

function Parameter({ name, entry, units }: { name: string; entry: Aggregate; units: UnitSystem }) {
  const rawUnit = pidUnits.get(name.replace(/ \([0-9A-F]{4}\)$/, '')) ?? '';
  const unit = rawUnit === '°C' ? tempUnitLabel(units) : rawUnit === 'km' ? distanceUnitLabel(units) : rawUnit;
  const format = (value: number) => {
    const n = rawUnit === '°C' ? convertTemp(value, units) : rawUnit === 'km' ? convertDistance(value, units) : value;
    return String(Number(n.toFixed(3)));
  };
  return (
    <View style={styles.row}>
      <Text style={styles.name}>{name}{unit ? ` · ${unit}` : ''}</Text>
      {entry.count > 0 ? (
        <>
          <Text style={styles.value}>{format(entry.min)}</Text>
          <Text style={styles.value}>{format(entry.sum / entry.count)}</Text>
          <Text style={styles.value}>{format(entry.max)}</Text>
        </>
      ) : (
        <Text style={styles.status}>Last · {entry.lastText}</Text>
      )}
    </View>
  );
}

export const ParameterSummary = memo(function ParameterSummary({ samples, units }: {
  samples: TelemetrySample[];
  units: UnitSystem;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = useMemo(() => summarize(samples), [samples]);
  if (!rows.length) return null;

  return (
    <View style={styles.panel}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.header}
        onPress={() => setExpanded(open => !open)}>
        <Text style={styles.title}>Extra parameters</Text>
        <Text style={styles.count}>{rows.length}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.textMuted} size={18} />
      </Pressable>
      {expanded && (
        <>
          <View style={styles.row}>
            <Text style={styles.name}>Parameter</Text>
            {['Min', 'Avg', 'Max'].map(label => <Text key={label} style={styles.label}>{label}</Text>)}
          </View>
          {rows.map(([name, entry]) => <Parameter key={name} name={name} entry={entry} units={units} />)}
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  panel: { borderRadius: radii.lg, paddingHorizontal: spacing.lg, backgroundColor: colors.surface },
  header: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', minHeight: 56 },
  title: { fontSize: 15, fontWeight: '600', color: colors.text, flex: 1 },
  count: { ...numeral, color: colors.textSecondary, fontSize: 14 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: spacing.md,
    borderTopColor: colors.border, borderTopWidth: 1,
  },
  name: { flex: 1.7, color: colors.textSecondary, fontWeight: '600', fontSize: 12 },
  label: { ...label, flex: 1, textAlign: 'right' },
  value: { ...numeral, flex: 1, textAlign: 'right', fontSize: 12 },
  status: { flex: 3, color: colors.text, textAlign: 'right', fontSize: 12 },
});
