import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TelemetryChart, type ChartMetricKey } from '@/components/charts/TelemetryChart';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ActionButton } from '@/components/live/shared';
import { FullScreenMapModal } from '@/components/map/FullScreenMapModal';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import { ParameterSummary } from '@/components/rides/ParameterSummary';
import { PerformanceStats } from '@/components/rides/PerformanceStats';
import { RideHighlights } from '@/components/rides/RideHighlights';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { TelemetryStrip } from '@/components/rides/TelemetryStrip';
import {
  convertDistance, convertSpeed, distanceUnitLabel, formatDuration, speedUnitLabel,
} from '@/config/bikeProfile';
import { exportAndShareRide, type RideExportFormat } from '@/export/rideExporter';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { rideRepository } from '@/storage/rideRepository';
import { hasValidPosition } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading } from '@/theme/typography';
import type { HeatmapMetric, MapStyleId, PeakEvent, RideDetail, UnitSystem } from '@/types';

const mapMetrics = [
  ['speed', 'Speed'], ['rpm', 'RPM'], ['accel', 'Accel / Brake'],
  ['throttle', 'Throttle'], ['coolant', 'Coolant'], ['hr', 'Heart Rate'], ['hrv', 'HRV (RR)'],
] as const;
const chartMetrics = [
  ['speed', 'Speed'], ['rpm', 'RPM'], ['accel', 'Accel'],
  ['throttle', 'Throttle'], ['elevation', 'Elevation'], ['coolant', 'Coolant'],
] as const;
const chartMetricsWithHeart = [...chartMetrics, ['heartRate', 'Heart rate']] as const;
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
              <ActionButton label="Cancel" onPress={onCancel} disabled={saving} style={styles.flex} />
              <ActionButton label="Save" variant="primary" onPress={() => void save()} busy={saving}
                disabled={!title.trim()} style={styles.flex} />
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
  mapStyle: MapStyleId;
  onChangeMapStyle: (style: MapStyleId) => void;
};

const Details = memo(function Details({
  id, units, mapStyle, onChangeMapStyle, deleteRide, updateRideMeta,
}: DetailProps) {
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
  const [fullMapOpen, setFullMapOpen] = useState(false);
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
  const hasHeartRate = useMemo(() => samples?.some(s => s.heartRateBpm != null), [samples]);
  const showSample = useCallback((index: number) => {
    setActiveSampleIndex(index);
    scroll.current?.scrollTo({ y: mapY.current, animated: true });
  }, []);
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
    showSample(index);
  }, [samples, ride?.stats, showSample]);

  if (loading) return <ActivityIndicator accessibilityLabel="Loading ride" color={colors.accent} style={styles.flex} />;
  if (!ride || ride.endedAt === null) {
    return (
      <View style={styles.empty}>
        <Text style={styles.heading}>{failed ? 'Could not load ride' : ride ? 'Ride in progress' : 'Ride not found'}</Text>
        {failed && <ActionButton label="Try again" variant="primary" onPress={() => setAttempt(n => n + 1)} />}
        <ActionButton label="Go back" onPress={goBack} />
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
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <View style={styles.flex} />
        <Pressable accessibilityRole="button" accessibilityLabel="Edit ride" disabled={busy}
          onPress={() => setEditing(true)} style={styles.icon}>
          <Ionicons name="create-outline" size={21} color={colors.text} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Show export options"
          onPress={() => scroll.current?.scrollToEnd({ animated: true })} style={styles.icon}>
          <Ionicons name="share-outline" size={21} color={colors.text} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete ride" disabled={busy}
          onPress={remove} style={styles.icon}>
          {deleting ? <ActivityIndicator color={colors.red} /> : <Ionicons name="trash-outline" color={colors.text} size={21} />}
        </Pressable>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={styles.content}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" style={styles.title}>{ride.title}</Text>
          <Text style={styles.body}>{rideDate(ride.startedAt)} · {ride.bikeName}</Text>
          <RideBadges ride={ride} />
        </View>
        <MetricStrip size="lg" metrics={[
          { label: 'Dist', value: convertDistance(stats.distanceKm, units).toFixed(1), unit: distanceUnitLabel(units) },
          { label: 'Time', value: formatDuration(stats.durationMs) },
          { label: 'Top', value: convertSpeed(stats.topSpeedKmh, units).toFixed(0), unit: speedUnitLabel(units) },
        ]} />
        <View style={styles.analysis} onLayout={event => { mapY.current = event.nativeEvent.layout.y; }}>
          {hasTrack ? (
            <>
              <RideMapOverlay samples={ride.samples} height={340} units={units} metric={mapMetric}
                mapStyle={mapStyle} onChangeMapStyle={onChangeMapStyle} onExpandPress={() => setFullMapOpen(true)}
                activeSampleIndex={activeSampleIndex} onSelectSampleIndex={setActiveSampleIndex}
                topSpeedEvent={stats.topSpeedEvent} maxAccelEvent={stats.maxAccelEvent} maxDecelEvent={stats.maxDecelEvent} />
              <MetricTabs<HeatmapMetric> options={mapMetrics} selected={mapMetric} onSelect={setMapMetric} />
            </>
          ) : <Text style={styles.body}>No GPS track was recorded.</Text>}
          <TelemetryStrip hasTrack={!!hasTrack} sample={activeSampleIndex === null ? undefined : ride.samples[activeSampleIndex]}
            sampleCount={stats.sampleCount} units={units} clear={() => setActiveSampleIndex(null)} />
        </View>
        <View style={styles.analysis}>
          <TelemetryChart samples={ride.samples} metric={chartMetric} units={units}
            activeIndex={activeSampleIndex} onScrubIndex={setActiveSampleIndex} />
          <MetricTabs<ChartMetricKey> options={hasHeartRate ? chartMetricsWithHeart : chartMetrics}
            selected={chartMetric} onSelect={setChartMetric} />
        </View>
        <RideHighlights samples={ride.samples} units={units} onSelect={showSample} />
        {!!ride.notes && <View style={styles.intro}>
          <Text style={styles.heading}>Ride notes</Text>
          <Text selectable style={styles.body}>{ride.notes}</Text>
        </View>}
        <PerformanceStats stats={stats} units={units} onPeak={selectPeak} />
        <ParameterSummary samples={ride.samples} units={units} />
        <View style={styles.intro}>
          <Text style={styles.heading}>Export</Text>
          <View style={styles.actions}>
            {formats.map(format => (
              <ActionButton key={format} label={format.toUpperCase()} icon="download-outline" style={styles.flex}
                busy={exporting === format} disabled={busy} onPress={() => void share(format)} />
            ))}
          </View>
        </View>
      </ScrollView>
      <FullScreenMapModal visible={fullMapOpen} onClose={() => setFullMapOpen(false)} title={ride.title}
        samples={ride.samples} metric={mapMetric} onChangeMetric={setMapMetric} units={units}
        mapStyle={mapStyle} onChangeMapStyle={onChangeMapStyle}
        activeSampleIndex={activeSampleIndex} onSelectSampleIndex={setActiveSampleIndex}
        topSpeedEvent={stats.topSpeedEvent} maxAccelEvent={stats.maxAccelEvent} maxDecelEvent={stats.maxDecelEvent} />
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
  const { settings, ready, updateSettings, updateRideMeta, deleteRide } = useAppState();
  const changeMapStyle = useCallback(
    (mapStyle: MapStyleId) => void updateSettings({ mapStyle }).catch(() => {}),
    [updateSettings],
  );
  return (
    <SafeAreaView style={styles.screen}>
      {ready ? <Details key={id} id={id} units={settings.unitSystem} mapStyle={settings.mapStyle}
        onChangeMapStyle={changeMapStyle} updateRideMeta={updateRideMeta} deleteRide={deleteRide} />
        : <ActivityIndicator color={colors.accent} style={styles.flex} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.lg },
  toolbar: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: spacing.xs },
  icon: { minHeight: 48, minWidth: 46, alignItems: 'center', justifyContent: 'center' },
  content: {
    width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs, gap: spacing.xxl, paddingBottom: 40,
  },
  intro: { gap: spacing.sm },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.7 },
  heading,
  body,
  analysis: { gap: spacing.md },
  tabs: { gap: spacing.xs },
  chip: {
    minHeight: 40, borderRadius: radii.pill, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center',
  },
  chipLabel: { color: colors.textSecondary, fontWeight: '600', fontSize: 13 },
  activeChip: { backgroundColor: colors.accentMuted },
  activeLabel: { color: colors.accentBright, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: spacing.sm },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)' },
  modalContent: { flexGrow: 1, padding: spacing.lg, justifyContent: 'center' },
  dialog: {
    backgroundColor: colors.surface, padding: spacing.xl, gap: spacing.md,
    width: '100%', maxWidth: 540, alignSelf: 'center', borderRadius: radii.lg,
  },
  input: {
    backgroundColor: colors.bg, color: colors.text, fontSize: 16, padding: spacing.md,
    minHeight: 50, borderRadius: radii.md,
  },
  notes: { minHeight: 112, textAlignVertical: 'top' },
});
