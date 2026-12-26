import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PID_REGISTRY } from '@/obd';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { EcuInfo, ObdSnapshot, PidCategory, PidReading } from '@/types';
import { tapHaptic } from './shared';

type PidFilter = 'All' | 'Engine' | 'Temp' | 'Fuel' | 'Air' | 'O2' | 'Electrical' | 'Other';

const FILTERS: PidFilter[] = [
  'All',
  'Engine',
  'Temp',
  'Fuel',
  'Air',
  'O2',
  'Electrical',
  'Other',
];

const CATEGORY_FILTER: Record<PidCategory, PidFilter> = {
  engine: 'Engine',
  speed: 'Engine',
  throttle: 'Engine',
  temperature: 'Temp',
  fuel: 'Fuel',
  air: 'Air',
  o2: 'O2',
  electrical: 'Electrical',
  emissions: 'Other',
  diagnostic: 'Other',
  other: 'Other',
};

interface PidRow {
  pid: string;
  name: string;
  unit: string;
  filter: PidFilter;
  haystack: string;
  reading: PidReading | null;
}

function buildRow(pid: string, reading: PidReading | null): PidRow {
  const definition = PID_REGISTRY[pid];
  const name = reading?.name ?? definition?.name ?? `Manufacturer parameter ${pid}`;
  const shortName = reading?.shortName ?? definition?.shortName ?? '';
  const unit = reading?.unit ?? definition?.unit ?? '';
  const category = reading?.category ?? definition?.category ?? 'other';
  return {
    pid,
    name,
    unit,
    // Catalyst temperatures are filed under emissions, but a rider looks for them with the temps.
    filter: unit === '°C' ? 'Temp' : CATEGORY_FILTER[category],
    // Short names use the subscript form (O₂), which nobody types.
    haystack: `${pid} ${name} ${shortName}`.toLowerCase().replace(/₂/g, '2'),
    reading,
  };
}

function formatReading(value: number | string | null): string {
  if (value === null) return '—';
  if (typeof value === 'string') return value || '—';
  if (!Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(Math.abs(value) < 10 ? 3 : 1);
}

function spacedHex(rawHex: string): string {
  return rawHex.replace(/\s+/g, '').replace(/(..)(?=.)/g, '$1 ');
}

export interface AllPidsViewProps {
  snapshot: ObdSnapshot;
  ecuInfo: EcuInfo | null;
  /** Replaces the list while no bike is connected. */
  emptyState?: React.ReactElement | null;
}

export const AllPidsView: React.FC<AllPidsViewProps> = ({ snapshot, ecuInfo, emptyState }) => {
  const [filter, setFilter] = useState<PidFilter>('All');
  const [query, setQuery] = useState('');
  const { rawReadings } = snapshot;
  const supportedPids = ecuInfo?.supportedPids;

  const rows = useMemo(() => {
    const pids = new Set([...(supportedPids ?? []), ...Object.keys(rawReadings)]);
    return [...pids].sort().map((pid) => buildRow(pid, rawReadings[pid] ?? null));
  }, [rawReadings, supportedPids]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (filter === 'All' || row.filter === filter) && (!needle || row.haystack.includes(needle))
    );
  }, [rows, filter, query]);

  const renderItem = useCallback(
    ({ item }: { item: PidRow }) => (
      <PidRowView pid={item.pid} name={item.name} unit={item.unit} reading={item.reading} />
    ),
    []
  );

  return (
    <View style={styles.container}>
      <View style={styles.summary}>
        <SummaryStat label="Supported" value={String(supportedPids?.length ?? 0)} />
        <SummaryStat label="Streaming" value={String(Object.keys(rawReadings).length)} live />
        <View style={styles.protocol}>
          <Text style={styles.summaryLabel}>PROTOCOL</Text>
          <Text style={styles.protocolValue} numberOfLines={2}>
            {ecuInfo?.protocol ?? '—'}
          </Text>
        </View>
      </View>

      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search name or PID"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search parameters"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.searchInput}
        />
        {query.length > 0 && (
          <Pressable
            onPress={() => setQuery('')}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chips}
        >
          {FILTERS.map((option) => {
            const selected = option === filter;
            return (
              <Pressable
                key={option}
                onPress={() => {
                  tapHaptic();
                  setFilter(option);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[styles.chip, selected && styles.chipSelected]}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={visible}
        keyExtractor={(row) => row.pid}
        renderItem={renderItem}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          rows.length === 0 && emptyState ? (
            emptyState
          ) : (
            <Text style={styles.empty}>
              {rows.length === 0
                ? 'Waiting for the ECU to report its parameters.'
                : 'No parameters match this filter.'}
            </Text>
          )
        }
      />
    </View>
  );
};

const SummaryStat: React.FC<{ label: string; value: string; live?: boolean }> = ({
  label,
  value,
  live = false,
}) => (
  <View>
    <Text style={styles.summaryLabel}>{label.toUpperCase()}</Text>
    <Text style={[styles.summaryValue, live && value !== '0' && styles.summaryLive]}>{value}</Text>
  </View>
);

/** Readings keep their identity until the PID is polled again, so unchanged rows skip rendering. */
const PidRowView = React.memo(function PidRowView({
  pid,
  name,
  unit,
  reading,
}: {
  pid: string;
  name: string;
  unit: string;
  reading: PidReading | null;
}) {
  const isText = typeof reading?.value === 'string';
  return (
    <View style={[styles.row, !reading && styles.rowWaiting]}>
      <View style={styles.rowTop}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{pid}</Text>
        </View>
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        {reading ? (
          <Text
            style={[styles.value, isText && styles.valueText]}
            numberOfLines={isText ? 2 : 1}
          >
            {formatReading(reading.value)}
            {unit ? <Text style={styles.unit}> {unit}</Text> : null}
          </Text>
        ) : (
          <Text style={styles.waiting}>Awaiting read</Text>
        )}
      </View>
      {reading && (
        <View style={styles.rowBottom}>
          <Text style={styles.meta}>
            MIN {formatReading(reading.minSeen)} / MAX {formatReading(reading.maxSeen)}
          </Text>
          <Text style={[styles.meta, styles.hex]} numberOfLines={1}>
            {spacedHex(reading.rawHex)}
          </Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1, gap: spacing.sm },
  summary: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginHorizontal: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryLabel: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  summaryValue: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  summaryLive: { color: colors.green },
  protocol: { flex: 1 },
  protocolValue: { color: colors.text, fontSize: 13, fontWeight: '600', marginTop: 4 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: spacing.sm },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.md },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.accent, borderColor: colors.accentBright },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  chipTextSelected: { color: colors.textInverse },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl, gap: spacing.sm },
  empty: {
    color: colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: spacing.xxl,
  },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 6,
  },
  rowWaiting: { opacity: 0.6 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  rowBottom: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  badge: {
    backgroundColor: colors.accentMuted,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  badgeText: { color: colors.accentBright, fontSize: 12, fontWeight: '700', fontFamily: fontMono },
  name: { flex: 1, color: colors.text, fontSize: 13, fontWeight: '600' },
  value: {
    maxWidth: '45%',
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  valueText: { fontSize: 13 },
  unit: { color: colors.textSecondary, fontSize: 11, fontWeight: '600' },
  waiting: { color: colors.textSecondary, fontSize: 12 },
  meta: {
    color: colors.textSecondary,
    fontSize: 11,
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  hex: { flexShrink: 1, color: colors.textMuted },
});
