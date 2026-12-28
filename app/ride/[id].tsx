import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TelemetryChart, type BikeTrace, type WatchTrace } from '@/components/charts/TelemetryChart';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { BottomSheet, SheetRow } from '@/components/live/BottomSheet';
import { ALL_METRICS, MetricPicker } from '@/components/live/MetricPicker';
import { ActionButton, Collapsible } from '@/components/live/shared';
import { FullScreenMapModal } from '@/components/map/FullScreenMapModal';
import { getMetricValue } from '@/components/map/heatmapUtils';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import { ExportSheet } from '@/components/rides/ExportSheet';
import { buildPeaks, type Moment } from '@/components/rides/moments';
import { ParameterSummary } from '@/components/rides/ParameterSummary';
import { PerformanceStats } from '@/components/rides/PerformanceStats';
import { RideHighlights } from '@/components/rides/RideHighlights';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { TelemetryStrip } from '@/components/rides/TelemetryStrip';
import {
  convertDistance, convertSpeed, distanceUnitLabel, formatDuration, speedUnitLabel,
} from '@/config/bikeProfile';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { rideRepository } from '@/storage/rideRepository';
import { hasMeasuredObdSpeed, hasValidPosition } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading } from '@/theme/typography';
import type { HeatmapMetric, MapStyleId, RideDetail, UnitSystem } from '@/types';

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/rides');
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
  const [sheet, setSheet] = useState<'share' | 'more' | null>(null);
  // One selection drives everything: the map pin, both timeline traces and the readout.
  const [activeSampleIndex, setActiveSampleIndex] = useState<number | null>(null);
  const [mapMetric, setMapMetric] = useState<HeatmapMetric>('speed');
  const [bikeTrace, setBikeTrace] = useState<BikeTrace>('speed');
  const [watchTrace, setWatchTrace] = useState<WatchTrace>('hr');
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
  const stats = ride?.stats;
  const hasTrack = useMemo(() => samples?.some(hasValidPosition) ?? false, [samples]);
  const recorded = useMemo(
    () => new Set(ALL_METRICS.filter(metric => samples?.some(sample => getMetricValue(sample, metric) !== null))),
    [samples],
  );
  const availableMetrics = useMemo(() => ALL_METRICS.filter(metric => recorded.has(metric)), [recorded]);
  const unavailable = useMemo(() => Object.fromEntries(
    ALL_METRICS.filter(metric => !recorded.has(metric)).map(metric => [
      metric,
      metric === 'hrv' ? 'No RR intervals recorded'
        : metric === 'hr' ? 'No heart rate recorded' : 'Not recorded on this ride',
    ]),
  ) as Partial<Record<HeatmapMetric, string>>, [recorded]);
  const peaks = useMemo(() => samples && stats ? buildPeaks(samples, stats, units) : [], [samples, stats, units]);

  // Changing a metric recolours the route and swaps its own trace. The cursor never moves.
  const selectMetric = useCallback((metric: HeatmapMetric) => {
    setMapMetric(metric);
    if (metric === 'hr' || metric === 'hrv') setWatchTrace(metric);
    else setBikeTrace(metric);
  }, []);
  const selectBikeTrace = useCallback((trace: BikeTrace) => {
    setBikeTrace(trace);
    if (trace !== 'elevation' && recorded.has(trace)) setMapMetric(trace);
  }, [recorded]);
  const selectMoment = useCallback((moment: Moment) => {
    setActiveSampleIndex(moment.index);
    if (moment.metric) selectMetric(moment.metric);
    scroll.current?.scrollTo({ y: mapY.current, animated: true });
  }, [selectMetric]);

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
  const active = activeSampleIndex === null ? undefined : ride.samples[activeSampleIndex];
  const bike = hasMeasuredObdSpeed(ride.stats);
  const speed = (kmh: number) => bike ? convertSpeed(kmh, units).toFixed(0) : '—';
  const maxHr = ride.stats.maxHeartRateBpm;

  return (
    <>
      <View style={styles.toolbar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} disabled={deleting}
          style={styles.icon}>
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>{ride.title}</Text>
          <Text style={styles.date} numberOfLines={1}>{rideDate(ride.startedAt)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Share ride" disabled={deleting}
          onPress={() => setSheet('share')} style={({ pressed }) => [styles.share, pressed && styles.pressed]}>
          <Ionicons name="share-outline" size={18} color={colors.accent} />
          <Text style={styles.shareText}>Share</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="More ride options" disabled={deleting}
          onPress={() => setSheet('more')} style={styles.icon}>
          {deleting ? <ActivityIndicator color={colors.red} />
            : <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />}
        </Pressable>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={styles.content}>
        <MetricStrip size="lg" columns={maxHr != null ? 3 : 2} metrics={[
          { label: 'Distance', value: convertDistance(ride.stats.distanceKm, units).toFixed(1), unit: distanceUnitLabel(units) },
          { label: 'Duration', value: formatDuration(ride.stats.durationMs) },
          { label: 'Top speed', value: speed(ride.stats.topSpeedKmh), unit: speedUnitLabel(units) },
          { label: 'Avg speed', value: speed(ride.stats.avgSpeedKmh), unit: speedUnitLabel(units) },
          ...(maxHr != null ? [{ label: '♥ Max HR', value: maxHr.toFixed(0), unit: 'bpm', color: colors.hr }] : []),
        ]} />
        <RideBadges ride={ride} />

        <View style={styles.analysis} onLayout={event => { mapY.current = event.nativeEvent.layout.y; }}>
          {hasTrack ? (
            <View>
              <RideMapOverlay samples={ride.samples} height={320} units={units} metric={mapMetric} showLegend={false}
                mapStyle={mapStyle} onChangeMapStyle={onChangeMapStyle} onExpandPress={() => setFullMapOpen(true)}
                activeSampleIndex={activeSampleIndex} onSelectSampleIndex={setActiveSampleIndex}
                topSpeedEvent={bike ? ride.stats.topSpeedEvent : null}
                maxAccelEvent={bike ? ride.stats.maxAccelEvent : null}
                maxDecelEvent={bike ? ride.stats.maxDecelEvent : null} maxHrEvent={ride.stats.maxHrEvent} />
              <View style={styles.metricPicker}>
                <MetricPicker metric={mapMetric} units={units} onChange={selectMetric} unavailable={unavailable} />
              </View>
            </View>
          ) : (
            <View style={styles.noRoute}>
              <Ionicons name="navigate-outline" size={18} color={colors.textMuted} />
              <Text style={styles.body}>No route recorded. The timeline below is complete.</Text>
            </View>
          )}
          <TelemetryStrip hasTrack={hasTrack} sample={active} sampleCount={ride.samples.length} units={units}
            clear={() => setActiveSampleIndex(null)} />
          {ride.samples.length > 0 && (
            <TelemetryChart samples={ride.samples} units={units}
              bikeTrace={bikeTrace} onChangeBikeTrace={selectBikeTrace}
              watchTrace={watchTrace} onChangeWatchTrace={selectMetric}
              hasHeartRate={recorded.has('hr')} hasRrData={recorded.has('hrv')}
              activeSampleIndex={activeSampleIndex} onScrub={setActiveSampleIndex} />
          )}
        </View>

        <RideHighlights samples={ride.samples} peaks={peaks} units={units} activeIndex={activeSampleIndex}
          onSelect={selectMoment} />

        <View style={styles.analysis}>
          <PerformanceStats stats={ride.stats} peaks={peaks} units={units} onSelect={selectMoment} />
          <ParameterSummary samples={ride.samples} units={units} />
          <Collapsible title="Ride notes" summary={ride.notes ? undefined : 'Empty'} contentStyle={styles.noteBody}>
            {ride.notes ? <Text selectable style={styles.body}>{ride.notes}</Text> : null}
            <ActionButton label={ride.notes ? 'Edit notes' : 'Add notes'} icon="create-outline"
              onPress={() => setEditing(true)} />
          </Collapsible>
        </View>
      </ScrollView>

      <ExportSheet ride={ride} hasTrack={hasTrack} units={units} visible={sheet === 'share'} onClose={() => setSheet(null)} />
      <BottomSheet visible={sheet === 'more'} onClose={() => setSheet(null)} title={ride.title}>
        <View>
          <SheetRow label="Edit title & notes" icon="create-outline"
            onPress={() => { setSheet(null); setEditing(true); }} />
          <SheetRow label="Delete ride" icon="trash-outline" color={colors.red}
            onPress={() => { setSheet(null); remove(); }} />
        </View>
      </BottomSheet>
      <FullScreenMapModal visible={fullMapOpen} onClose={() => setFullMapOpen(false)} title={ride.title}
        samples={ride.samples} metric={mapMetric} onChangeMetric={selectMetric} availableMetrics={availableMetrics}
        units={units} mapStyle={mapStyle} onChangeMapStyle={onChangeMapStyle}
        activeSampleIndex={activeSampleIndex} onSelectSampleIndex={setActiveSampleIndex}
        topSpeedEvent={bike ? ride.stats.topSpeedEvent : null} maxAccelEvent={bike ? ride.stats.maxAccelEvent : null}
        maxDecelEvent={bike ? ride.stats.maxDecelEvent : null} maxHrEvent={ride.stats.maxHrEvent} />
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
  toolbar: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: spacing.xs },
  icon: { minHeight: 48, minWidth: 46, alignItems: 'center', justifyContent: 'center' },
  content: {
    width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs, gap: spacing.xl, paddingBottom: 40,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  date: { color: colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  share: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14,
    borderRadius: radii.pill, backgroundColor: colors.accentMuted,
  },
  shareText: { color: colors.accentBright, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  heading,
  body,
  analysis: { gap: spacing.md },
  metricPicker: { position: 'absolute', left: spacing.md, bottom: 24, alignItems: 'flex-start' },
  noRoute: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg,
    borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  noteBody: { gap: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.sm },
  overlay: { flex: 1, backgroundColor: colors.backdrop },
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
