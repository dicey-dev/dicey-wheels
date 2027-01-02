import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PID_REGISTRY } from '@/obd';
import { colors, radii, spacing } from '@/theme/colors';
import { body, code, fonts, label as labelText, numeral } from '@/theme/typography';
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

const GROUP_TITLES: Record<PidFilter, string> = {
  All: 'All',
  Engine: 'Engine',
  Temp: 'Temperatures',
  Fuel: 'Fuel',
  Air: 'Air',
  O2: 'Oxygen sensors',
  Electrical: 'Electrical',
  Other: 'Other',
};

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
  const name = reading?.name ?? definition?.name ?? `Unrecognised parameter ${pid}`;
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
}

export const AllPidsView: React.FC<AllPidsViewProps> = ({ snapshot, ecuInfo }) => {
  const [filter, setFilter] = useState<PidFilter>('All');
  const [query, setQuery] = useState('');
  const { rawReadings } = snapshot;
  const supportedPids = ecuInfo?.supportedPids;

  const rows = useMemo(() => {
    const pids = new Set([...(supportedPids ?? []), ...Object.keys(rawReadings)]);
    return [...pids].sort().map((pid) => buildRow(pid, rawReadings[pid] ?? null));
  }, [rawReadings, supportedPids]);

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return FILTERS.filter((group) => group !== 'All' && (filter === 'All' || filter === group))
      .map((group) => ({
        title: GROUP_TITLES[group],
        data: rows.filter(
          (row) => row.filter === group && (!needle || row.haystack.includes(needle))
        ),
      }))
      .filter((section) => section.data.length > 0);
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
          <Text style={styles.summaryLabel}>Protocol</Text>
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

      <SectionList
        sections={sections}
        keyExtractor={(row) => row.pid}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <Text style={styles.sectionHeader} accessibilityRole="header">
            {section.title}
            <Text style={styles.sectionCount}>  {section.data.length}</Text>
          </Text>
        )}
        stickySectionHeadersEnabled
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {rows.length === 0
              ? 'Waiting for the ECU to report its parameters.'
              : 'No parameters match this search.'}
          </Text>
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
    <Text style={styles.summaryLabel}>{label}</Text>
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
        <Text style={styles.pid} numberOfLines={1}>
          {pid}
        </Text>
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
          <Text style={[styles.meta, styles.range]}>
            {formatReading(reading.minSeen)} – {formatReading(reading.maxSeen)}
          </Text>
          <Text style={styles.hex} numberOfLines={1}>
            {spacedHex(reading.rawHex)}
          </Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1, gap: spacing.md },
  summary: {
    flexDirection: 'row',
    gap: spacing.xxl,
    marginHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  summaryLabel: labelText,
  summaryValue: { ...numeral, fontSize: 24 },
  summaryLive: { color: colors.green },
  protocol: { flex: 1 },
  protocolValue: { color: colors.text, fontSize: 13, fontFamily: fonts.medium, marginTop: spacing.xs },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 46,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, fontFamily: fonts.regular, paddingVertical: spacing.sm },
  chips: { gap: spacing.xs, paddingHorizontal: spacing.lg },
  chip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: radii.pill,
  },
  chipSelected: { backgroundColor: colors.accentMuted },
  chipText: { color: colors.textSecondary, fontSize: 13, fontFamily: fonts.medium },
  chipTextSelected: { color: colors.accentBright, fontFamily: fonts.semibold },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl },
  empty: { ...body, textAlign: 'center', paddingVertical: spacing.xxxl },
  sectionHeader: {
    color: colors.text,
    fontSize: 14,
    fontFamily: fonts.semibold,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: colors.bg,
  },
  sectionCount: { color: colors.textMuted, fontFamily: fonts.medium, fontVariant: ['tabular-nums'] },
  row: {
    paddingVertical: 14,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowWaiting: { opacity: 0.55 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  rowBottom: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  pid: { ...code, color: colors.accent, width: 36 },
  name: { flex: 1, color: colors.text, fontSize: 14, fontFamily: fonts.medium },
  value: { ...numeral, maxWidth: '45%', fontSize: 18, textAlign: 'right' },
  valueText: { fontSize: 13, fontFamily: fonts.regular },
  unit: { color: colors.textMuted, fontSize: 12, fontFamily: fonts.medium },
  waiting: { color: colors.textSecondary, fontSize: 12, fontFamily: fonts.regular },
  meta: { ...numeral, color: colors.textMuted, fontSize: 11, fontFamily: fonts.regular },
  range: { marginLeft: 48 },
  hex: { ...code, fontSize: 11, flexShrink: 1 },
});
