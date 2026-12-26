import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TelemetryChart, type ChartMetricKey } from '@/components/charts/TelemetryChart';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import { ParameterSummary } from '@/components/rides/ParameterSummary';
import { PerformanceStats } from '@/components/rides/PerformanceStats';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { TelemetryStrip } from '@/components/rides/TelemetryStrip';
import { exportAndShareRide, type RideExportFormat } from '@/export/rideExporter';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { rideRepository } from '@/storage/rideRepository';
import { hasValidPosition } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import type { HeatmapMetric, PeakEvent, RideDetail, UnitSystem } from '@/types';

const mapMetrics = [
  ['speed', 'Speed'], ['rpm', 'RPM'], ['accel', 'Accel / Brake'],
  ['throttle', 'Throttle'], ['lean', 'Lean'], ['coolant', 'Coolant'],
] as const;
const chartMetrics = [
  ['speed', 'Speed'], ['rpm', 'RPM'], ['accel', 'Accel'],
  ['throttle', 'Throttle'], ['elevation', 'Elevation'], ['coolant', 'Coolant'],
] as const;
const formats: RideExportFormat[] = ['gpx', 'csv', 'json'];

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/rides');
}

function MetricTabs<T extends string>({ options, selected, onSelect }: {
  options: ReadonlyArray<readonly [T, string]>;
  selected: T;
  onSelect: (key: T) => void;
}) {
  const bar = useRef<ScrollView>(null);
  useEffect(() => {
    // Peak shortcuts can select a metric while the bar is scrolled to the far end.
    if (selected === 'speed' || selected === 'accel') bar.current?.scrollTo({ x: 0, animated: true });
  }, [selected]);
  return (
    <ScrollView ref={bar} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
      {options.map(([key, label]) => (
        <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: selected === key }}
          style={[styles.chip, selected === key && styles.activeChip]} onPress={() => onSelect(key)}>
          <Text style={[styles.chipLabel, selected === key && styles.activeLabel]}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function EditRide({ ride, onCancel, onSave }: {
  ride: RideDetail;
  onCancel: () => void;
  onSave: (changes: Pick<RideDetail, 'title' | 'notes'>) => Promise<void>;
}) {
  const [title, setTitle] = useState(ride.title);
  const [notes, setNotes] = useState(ride.notes);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await onSave({ title: title.trim(), notes: notes.trim() });
    } catch {
      setSaving(false);
      Alert.alert('Could not save changes', 'Your edits are still here. Please try again.');
    }
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={() => { if (!saving) onCancel(); }}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
          <View style={styles.dialog}>
            <Text style={styles.heading}>Edit ride</Text>
            <Text style={styles.body}>Title</Text>
            <TextInput accessibilityLabel="Ride title" style={styles.input} value={title}
              onChangeText={setTitle} editable={!saving} selectionColor={colors.accent} />
            <Text style={styles.body}>Notes</Text>
            <TextInput accessibilityLabel="Ride notes" style={[styles.input, styles.notes]} value={notes}
              onChangeText={setNotes} multiline editable={!saving} selectionColor={colors.accent}
              placeholder="Add ride notes" placeholderTextColor={colors.textSecondary} />
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" onPress={onCancel} disabled={saving} style={styles.button}>
                <Text style={styles.buttonText}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={save} disabled={saving || !title.trim()}
                style={[styles.button, styles.primary, !title.trim() && styles.dim]}>
                {saving ? <ActivityIndicator color={colors.bg} /> : <Text style={styles.activeLabel}>Save changes</Text>}
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type DetailProps = Pick<AppContextValue, 'deleteRide' | 'updateRideMeta'> & {
  id: string;
  units: UnitSystem;
};

const Details = memo(function Details({ id, units, deleteRide, updateRideMeta }: DetailProps) {
  const [ride, setRide] = useState<RideDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState<RideExportFormat | null>(null);
  const [mapMetric, setMapMetric] = useState<HeatmapMetric>('speed');
  const [chartMetric, setChartMetric] = useState<ChartMetricKey>('speed');
  const [activeSampleIndex, setActiveSampleIndex] = useState<number | null>(null);
  const scroll = useRef<ScrollView>(null);
  const mapY = useRef(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setFailed(false);
    rideRepository.getRideDetail(id)
      .then(result => { if (current) setRide(result); })
      .catch(() => { if (current) setFailed(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, attempt]);

  const samples = ride?.samples;
  const hasTrack = useMemo(() => samples?.some(hasValidPosition), [samples]);
  const selectPeak = useCallback((event: PeakEvent) => {
    if (!samples?.length) return;
    const index = samples.findIndex(s => s.timestamp === event.timestamp && s.elapsedMs === event.elapsedMs);
    if (index < 0) {
      Alert.alert('Point unavailable', 'The original sample is missing from this ride.');
      return;
    }
    const metric = event === ride?.stats.topSpeedEvent ? 'speed' : 'accel';
    setMapMetric(metric);
    setChartMetric(metric);
    setActiveSampleIndex(index);
    scroll.current?.scrollTo({ y: mapY.current, animated: true });
  }, [samples, ride?.stats]);

  if (loading) return <ActivityIndicator accessibilityLabel="Loading ride" color={colors.accent} style={styles.flex} />;
  if (!ride || ride.endedAt === null) {
    return (
      <View style={styles.empty}>
        <Text style={styles.heading}>{failed ? 'Could not load ride' : ride ? 'Ride in progress' : 'Ride not found'}</Text>
        {failed && <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)} style={styles.chip}>
          <Text style={styles.chipLabel}>Try again</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" onPress={goBack} style={styles.chip}>
          <Text style={styles.chipLabel}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  const { stats } = ride;
  const busy = deleting || exporting !== null;
  const remove = () => Alert.alert('Delete ride?', `“${ride.title}” and its telemetry will be permanently deleted.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      setDeleting(true);
      try {
        await deleteRide(ride.id);
        goBack();
      } catch {
        setDeleting(false);
        Alert.alert('Could not delete ride', 'Please try again.');
      }
    } },
  ]);
  const share = async (format: RideExportFormat) => {
    setExporting(format);
    try {
      await exportAndShareRide(ride, format);
    } catch (error) {
      Alert.alert('Export failed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <View style={styles.toolbar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} disabled={deleting}
          style={styles.icon}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.toolbarTitle} numberOfLines={1}>{ride.title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit ride" disabled={busy}
          onPress={() => setEditing(true)} style={styles.icon}>
          <Ionicons name="create-outline" size={23} color={colors.text} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Show export options"
          onPress={() => scroll.current?.scrollToEnd({ animated: true })} style={styles.icon}>
          <Ionicons name="share-outline" size={23} color={colors.text} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete ride" disabled={busy}
          onPress={remove} style={styles.icon}>
          {deleting ? <ActivityIndicator color={colors.red} /> : <Ionicons name="trash-outline" color={colors.red} size={21} />}
        </Pressable>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={styles.content}>
        <View style={styles.intro}>
          <RideBadges ride={ride} />
          <Text accessibilityRole="header" style={styles.title}>{ride.title}</Text>
          <Text style={styles.body}>{rideDate(ride.startedAt)}{'\n'}{ride.bikeName}</Text>
        </View>
        <View style={styles.analysis} onLayout={event => { mapY.current = event.nativeEvent.layout.y; }}>
          {hasTrack ? (
            <>
              <MetricTabs<HeatmapMetric> options={mapMetrics} selected={mapMetric} onSelect={setMapMetric} />
              <RideMapOverlay samples={ride.samples} height={300} units={units} metric={mapMetric}
                activeSampleIndex={activeSampleIndex} onSelectSampleIndex={setActiveSampleIndex}
                topSpeedEvent={stats.topSpeedEvent} maxAccelEvent={stats.maxAccelEvent} maxDecelEvent={stats.maxDecelEvent} />
            </>
          ) : <Text style={styles.body}>No GPS track was recorded.</Text>}
          <TelemetryStrip hasTrack={!!hasTrack} sample={activeSampleIndex === null ? undefined : ride.samples[activeSampleIndex]}
            stats={stats} units={units} clear={() => setActiveSampleIndex(null)} />
          <MetricTabs<ChartMetricKey> options={chartMetrics} selected={chartMetric} onSelect={setChartMetric} />
          <TelemetryChart samples={ride.samples} metric={chartMetric} units={units}
            activeIndex={activeSampleIndex} onScrubIndex={setActiveSampleIndex} />
        </View>
        {!!ride.notes && <View style={styles.intro}>
          <Text style={styles.heading}>Ride notes</Text>
          <Text selectable style={styles.body}>{ride.notes}</Text>
        </View>}
        <PerformanceStats stats={stats} units={units} onPeak={selectPeak} />
        <ParameterSummary samples={ride.samples} units={units} />
        <View style={styles.intro}>
          <Text style={styles.heading}>Export ride</Text>
          <View style={styles.actions}>
            {formats.map(format => (
              <Pressable key={format} accessibilityRole="button" accessibilityLabel={`Export ${format.toUpperCase()}`}
                style={({ pressed }) => [styles.button, (pressed || (busy && format !== exporting)) && styles.dim]}
                disabled={busy} onPress={() => share(format)}>
                {exporting === format ? <ActivityIndicator color={colors.accent} /> : (
                  <>
                    <Ionicons name="download-outline" size={20} color={colors.accentBright} />
                    <Text style={styles.buttonText}>Export {format.toUpperCase()}</Text>
                  </>
                )}
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
      {editing && (
        <EditRide ride={ride} onCancel={() => setEditing(false)} onSave={async changes => {
          await updateRideMeta(ride.id, changes);
          setRide({ ...ride, ...changes });
          setEditing(false);
        }} />
      )}
    </>
  );
});

export default function RideDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { settings, ready, updateRideMeta, deleteRide } = useAppState();
  return (
    <SafeAreaView style={styles.screen}>
      {ready ? <Details key={id} id={id} units={settings.unitSystem} updateRideMeta={updateRideMeta} deleteRide={deleteRide} />
        : <ActivityIndicator color={colors.accent} style={styles.flex} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.lg },
  toolbar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface,
    borderBottomWidth: 1, borderColor: colors.border, minHeight: 56, paddingHorizontal: spacing.xs,
  },
  toolbarTitle: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '700' },
  icon: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  content: {
    width: '100%', maxWidth: 760, alignSelf: 'center', padding: spacing.lg,
    gap: spacing.xxl, paddingBottom: 40,
  },
  intro: { gap: spacing.sm },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.8 },
  heading: { color: colors.text, fontSize: 19, fontWeight: '800', letterSpacing: -0.4 },
  body: { color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
  analysis: { gap: spacing.sm },
  tabs: { gap: spacing.sm },
  chip: {
    minHeight: 45, borderRadius: radii.md, paddingHorizontal: spacing.lg,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceElevated,
  },
  chipLabel: { color: colors.textSecondary, fontWeight: '700', fontSize: 14 },
  activeChip: { backgroundColor: colors.accent },
  activeLabel: { color: colors.bg, fontWeight: '800', fontSize: 14, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm },
  button: {
    backgroundColor: colors.surfaceElevated, borderRadius: radii.md, padding: spacing.sm,
    minHeight: 52, flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.xs,
  },
  buttonText: { color: colors.text, fontWeight: '700', fontSize: 13, textAlign: 'center' },
  primary: { backgroundColor: colors.accent },
  dim: { opacity: 0.55 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)' },
  modalContent: { flexGrow: 1, padding: spacing.lg, justifyContent: 'center' },
  dialog: {
    backgroundColor: colors.surface, padding: spacing.lg, gap: spacing.md,
    width: '100%', maxWidth: 540, alignSelf: 'center', borderRadius: radii.lg,
  },
  input: {
    backgroundColor: colors.bg, color: colors.text, fontSize: 16, padding: spacing.md,
    minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: radii.sm,
  },
  notes: { minHeight: 112, textAlignVertical: 'top' },
});
