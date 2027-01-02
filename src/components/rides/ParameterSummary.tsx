import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Collapsible } from '@/components/live/shared';
import { convertDistance, convertTemp, distanceUnitLabel, tempUnitLabel } from '@/config/bikeProfile';
import { PID_DEFINITIONS } from '@/obd/pidRegistry';
import { colors, spacing } from '@/theme/colors';
import { fonts, label, numeral } from '@/theme/typography';
import type { TelemetrySample, UnitSystem } from '@/types';

const pidUnits = new Map(PID_DEFINITIONS.map(pid => [pid.shortName, pid.unit]));
// The sample ride and snapshot fallbacks use descriptive names instead of registry keys.
for (const [name, unit] of Object.entries({
  STFT: '%', LTFT: '%', 'O2 Voltage': 'V', 'Run Time': 's', 'Ambient Temp': '°C', 'Catalyst Temp': '°C',
})) pidUnits.set(name, unit);

/** Parameters with their own sample column; everything else arrives through `extraPids`. */
const CORE = [
  ['rpm', 'Engine RPM', 'rpm'], ['throttlePct', 'Throttle', '%'], ['engineLoadPct', 'Engine load', '%'],
  ['coolantTempC', 'Coolant', '°C'], ['oilTempC', 'Engine oil', '°C'], ['intakeTempC', 'Intake air', '°C'],
  ['batteryVoltage', 'Battery', 'V'], ['mapKpa', 'Manifold pressure', 'kPa'],
  ['timingAdvanceDeg', 'Timing advance', '°'], ['fuelLevelPct', 'Fuel level', '%'],
  ['fuelRateLph', 'Fuel rate', 'L/h'],
] as const satisfies ReadonlyArray<readonly [keyof TelemetrySample, string, string]>;

type Aggregate = { min: number; max: number; sum: number; count: number; lastText?: string };

function summarize(samples: TelemetrySample[]) {
  const core = new Map<string, Aggregate>();
  const extra = new Map<string, Aggregate>();
  const add = (into: Map<string, Aggregate>, name: string, value: number | string) => {
    let entry = into.get(name);
    if (!entry) {
      entry = { min: Infinity, max: -Infinity, sum: 0, count: 0 };
      into.set(name, entry);
    }
    if (typeof value === 'string') {
      entry.lastText = value;
    } else if (Number.isFinite(value)) {
      entry.min = Math.min(entry.min, value);
      entry.max = Math.max(entry.max, value);
      entry.sum += value;
      entry.count++;
    }
  };
  for (const sample of samples) {
    for (const [field, name] of CORE) {
      const value = sample[field];
      if (value !== null) add(core, name, value);
    }
    for (const [name, value] of Object.entries(sample.extraPids ?? {})) {
      if (name.startsWith('raw.') || name.startsWith('offset.')) continue;
      add(extra, name, value);
    }
  }
  return [
    ...CORE.flatMap(([, name, unit]) => {
      const entry = core.get(name);
      return entry ? [{ name, unit: unit as string, entry }] : [];
    }),
    ...[...extra].sort(([a], [b]) => a.localeCompare(b)).map(([name, entry]) => ({
      name, unit: pidUnits.get(name.replace(/ \([0-9A-F]{4}\)$/, '')) ?? '', entry,
    })),
  ];
}

function Parameter({ name, unit: rawUnit, entry, units }: {
  name: string;
  unit: string;
  entry: Aggregate;
  units: UnitSystem;
}) {
  const unit = rawUnit === '°C' ? tempUnitLabel(units) : rawUnit === 'km' ? distanceUnitLabel(units) : rawUnit;
  const format = (value: number) => {
    const n = rawUnit === '°C' ? convertTemp(value, units) : rawUnit === 'km' ? convertDistance(value, units) : value;
    return String(Number(n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2)));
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
  const rows = useMemo(() => summarize(samples), [samples]);
  if (!rows.length) return null;

  return (
    <Collapsible title="All telemetry" summary={`${rows.length} ${rows.length === 1 ? 'channel' : 'channels'}`}>
      <View style={[styles.row, styles.head]}>
        <Text style={styles.name}>Parameter</Text>
        {['Min', 'Avg', 'Max'].map(label => <Text key={label} style={styles.label}>{label}</Text>)}
      </View>
      {rows.map(row => <Parameter key={row.name} {...row} units={units} />)}
    </Collapsible>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: spacing.md,
    borderTopColor: colors.border, borderTopWidth: 1,
  },
  head: { borderTopWidth: 0, paddingTop: 0 },
  name: { flex: 1.7, color: colors.textSecondary, fontFamily: fonts.medium, fontSize: 12 },
  label: { ...label, flex: 1, textAlign: 'right' },
  value: { ...numeral, flex: 1, textAlign: 'right', fontSize: 13 },
  status: { flex: 3, color: colors.text, fontFamily: fonts.regular, textAlign: 'right', fontSize: 12 },
});
