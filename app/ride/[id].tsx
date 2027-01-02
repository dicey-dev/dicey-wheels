import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { RIDE_METRICS, type RideMetric } from '@/components/charts/rideMetrics';
import { TelemetryChart } from '@/components/charts/TelemetryChart';
import { useRideReplay } from '@/components/charts/useRideReplay';
import { BottomSheet, SheetRow } from '@/components/live/BottomSheet';
import { ActionButton, Collapsible, type IconName } from '@/components/live/shared';
import { getMetricLegend, getMetricValue, rideMetricRange } from '@/components/map/heatmapUtils';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import { ExportSheet } from '@/components/rides/ExportSheet';
import { MetricSwitcher } from '@/components/rides/MetricSwitcher';
import { buildPeaks, type Moment } from '@/components/rides/moments';
import { ParameterSummary } from '@/components/rides/ParameterSummary';
import { PerformanceStats } from '@/components/rides/PerformanceStats';
import { RideHighlights } from '@/components/rides/RideHighlights';
import { RideBadges, rideDate } from '@/components/rides/RideIdentity';
import { StatTray } from '@/components/rides/StatTray';
import { useAppState, type AppContextValue } from '@/state/AppContext';
import { rideRepository } from '@/storage/rideRepository';
import { hasMeasuredObdSpeed, hasValidPosition } from '@/telemetry/rideStats';
import { colors, radii, spacing } from '@/theme/colors';
import { body, fonts, heading } from '@/theme/typography';
import type { AppSettings, MapStyleId, RideDetail, TelemetrySample, UnitSystem } from '@/types';

/** Map height under the status bar, before it fades into the page. */
const MAP_HEIGHT = 300;
const FADE = 72;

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

/** Round control that floats over the map. */
function MapButton({ icon, label, onPress, disabled, children }: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} hitSlop={4}
      style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
      {children ?? <Ionicons name={icon} size={20} color={colors.text} />}
    </Pressable>
  );
}

/** What the route colours mean, in one line beside the date. */
const MetricKey = memo(function MetricKey({ samples, metric, units }: {
  samples: TelemetrySample[];
  metric: RideMetric;
  units: UnitSystem;
}) {
  const { stops, unit } = useMemo(
    () => getMetricLegend(metric, units, rideMetricRange(samples, metric)), [samples, metric, units]
  );
  const last = stops[stops.length - 1];
  const number = (text: string) => text.match(/^[+\-−]?[\d.,]+k?\+?/)?.[0] ?? text;
  return (
    <View style={styles.key} accessible accessibilityLabel={`Route colours from ${stops[0].label} to ${last.label}`}>
      <Text style={styles.keyText}>{number(stops[0].label)}</Text>
      <Svg width={42} height={4}>
        <Defs>
          <LinearGradient id="key" x1="0" y1="0" x2="1" y2="0">
            {stops.map(({ color }, i) => <Stop key={i} offset={i / (stops.length - 1)} stopColor={color} />)}
          </LinearGradient>
        </Defs>
        <Rect width={42} height={4} rx={2} fill="url(#key)" />
      </Svg>
      <Text style={styles.keyText}>{number(last.label)} {unit}</Text>
    </View>
  );
});

type DetailProps = Pick<AppContextValue, 'deleteRide' | 'updateRideMeta'> & {
  id: string;
  settings: AppSettings;
  onChangeMapStyle: (style: MapStyleId) => void;
};

const Details = memo(function Details({ id, settings, onChangeMapStyle, deleteRide, updateRideMeta }: DetailProps) {
  const units = settings.unitSystem;
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [ride, setRide] = useState<RideDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sheet, setSheet] = useState<'share' | 'more' | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  // One sample and one channel drive everything: the map, the chart and the readout.
  const [activeSampleIndex, setActiveSampleIndex] = useState<number | null>(null);
  const [chosen, setChosen] = useState<RideMetric>('speed');
  const scroll = useRef<ScrollView>(null);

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

  // The system back gesture folds the map before it leaves the ride.
  useEffect(() => {
    if (!mapOpen) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { setMapOpen(false); return true; });
    return () => back.remove();
  }, [mapOpen]);

  const samples = useMemo(() => ride?.samples ?? [], [ride?.samples]);
  const stats = ride?.stats;
  const hasTrack = useMemo(() => samples.some(hasValidPosition), [samples]);
  const recorded = useMemo(() => new Set(RIDE_METRICS.map(({ value }) => value)
    .filter(metric => samples.some(sample => getMetricValue(sample, metric) !== null))), [samples]);
  const metric = recorded.has(chosen) ? chosen : RIDE_METRICS.find(({ value }) => recorded.has(value))?.value ?? chosen;
  const peaks = useMemo(() => stats ? buildPeaks(samples, stats, units) : [], [samples, stats, units]);

  const replay = useRideReplay(samples, activeSampleIndex, setActiveSampleIndex);
  const stopReplay = replay.stop;
  // Any touch takes the cursor over from the replay.
  const select = useCallback((index: number | null) => {
    stopReplay();
    setActiveSampleIndex(index);
  }, [stopReplay]);
  const selectMoment = useCallback((moment: Moment) => {
    select(moment.index);
    if (moment.metric && moment.metric !== 'hrv') setChosen(moment.metric);
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, [select]);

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
  const bike = hasMeasuredObdSpeed(ride.stats);
  const toggleMap = () => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    setMapOpen(open => !open);
  };
  const mapHeight = mapOpen ? window.height : MAP_HEIGHT + insets.top;
  const switcher = <MetricSwitcher metric={metric} recorded={recorded} onChange={setChosen} />;

  return (
    <>
      <ScrollView ref={scroll} scrollEnabled={!mapOpen} showsVerticalScrollIndicator={false}
        contentContainerStyle={!mapOpen && { paddingBottom: insets.bottom + 40 }}>
        {hasTrack ? (
          <View style={{ height: mapHeight }}>
            <RideMapOverlay samples={samples} height={mapHeight} borderless units={units} metric={metric}
              showLegend={false} mapStyle={settings.mapStyle} onChangeMapStyle={onChangeMapStyle}
              showStylePicker={mapOpen} topControlsOffset={insets.top + 66} controls={mapOpen ? 'full' : 'none'}
              topInset={insets.top + 40} bottomInset={mapOpen ? insets.bottom + 72 : 34}
              activeSampleIndex={activeSampleIndex} onSelectSampleIndex={select}
              topSpeedEvent={mapOpen && bike ? ride.stats.topSpeedEvent : null}
              maxAccelEvent={mapOpen && bike ? ride.stats.maxAccelEvent : null}
              maxDecelEvent={mapOpen && bike ? ride.stats.maxDecelEvent : null}
              maxHrEvent={mapOpen ? ride.stats.maxHrEvent : null} />
            {mapOpen ? (
              <View style={[styles.mapSwitcher, { bottom: insets.bottom + spacing.md }]}>{switcher}</View>
            ) : (
              <>
                <Svg pointerEvents="none" width="100%" height={FADE} style={styles.fade}>
                  <Defs>
                    <LinearGradient id="page" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor={colors.bg} stopOpacity="0" />
                      <Stop offset="1" stopColor={colors.bg} stopOpacity="1" />
                    </LinearGradient>
                  </Defs>
                  <Rect width="100%" height={FADE} fill="url(#page)" />
                </Svg>
                <View style={styles.expand}><MapButton icon="expand" label="Expand map" onPress={toggleMap} /></View>
              </>
            )}
          </View>
        ) : <View style={{ height: insets.top + 64 }} />}

        {!mapOpen && (
          <View style={styles.content}>
            <View style={hasTrack && styles.overMap}>
              <Text accessibilityRole="header" style={styles.title} numberOfLines={2}>{ride.title}</Text>
              <View style={styles.dateRow}>
                <Text style={styles.date} numberOfLines={1}>{rideDate(ride.startedAt)}</Text>
                {hasTrack && recorded.size > 0 && <MetricKey samples={samples} metric={metric} units={units} />}
              </View>
            </View>
            {!hasTrack && (
              <View style={styles.noRoute}>
                <Ionicons name="navigate-outline" size={18} color={colors.textMuted} />
                <Text style={styles.noRouteText}>No route recorded. The chart below is complete.</Text>
              </View>
            )}
            <StatTray stats={ride.stats} units={units} framed />
            {samples.length > 0 && (
              <View style={styles.analysis}>
                {switcher}
                <TelemetryChart samples={samples} stats={ride.stats} metric={metric} units={units}
                  profile={settings.bikeProfile} maxHrBpm={settings.riderMaxHrBpm} activeSampleIndex={activeSampleIndex}
                  onScrub={select} playing={replay.playing} onTogglePlay={replay.toggle} />
                <RideHighlights samples={samples} units={units} activeIndex={activeSampleIndex} onSelect={select} />
              </View>
            )}
            <View style={styles.drawers}>
              <ParameterSummary samples={samples} units={units} />
              <PerformanceStats stats={ride.stats} peaks={peaks} units={units} onSelect={selectMoment} />
              <Collapsible title="Ride notes" summary={ride.notes ? undefined : 'Empty'} contentStyle={styles.noteBody}>
                {ride.notes ? <Text selectable style={styles.body}>{ride.notes}</Text> : null}
                <ActionButton label={ride.notes ? 'Edit notes' : 'Add notes'} icon="create-outline"
                  onPress={() => setEditing(true)} />
              </Collapsible>
            </View>
            <RideBadges ride={ride} />
          </View>
        )}
      </ScrollView>

      <View style={[styles.bar, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
        {mapOpen ? <MapButton icon="contract" label="Close full map" onPress={toggleMap} />
          : <MapButton icon="chevron-back" label="Back" onPress={goBack} disabled={deleting} />}
        <View style={styles.flex} pointerEvents="none" />
        <MapButton icon="share-outline" label="Share ride" onPress={() => { stopReplay(); setSheet('share'); }}
          disabled={deleting} />
        <MapButton icon="ellipsis-horizontal" label="More ride options" onPress={() => setSheet('more')}
          disabled={deleting}>
          {deleting ? <ActivityIndicator color={colors.red} /> : undefined}
        </MapButton>
      </View>

      <ExportSheet ride={ride} hasTrack={hasTrack} units={units} visible={sheet === 'share'} onClose={() => setSheet(null)} />
      <BottomSheet visible={sheet === 'more'} onClose={() => setSheet(null)} title={ride.title}>
        <View>
          <SheetRow label="Edit title & notes" icon="create-outline"
            onPress={() => { setSheet(null); setEditing(true); }} />
          <SheetRow label="Delete ride" icon="trash-outline" color={colors.red}
            onPress={() => { setSheet(null); remove(); }} />
        </View>
      </BottomSheet>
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
    <SafeAreaView style={styles.screen} edges={['left', 'right']}>
      {ready ? <Details key={id} id={id} settings={settings} onChangeMapStyle={changeMapStyle}
        updateRideMeta={updateRideMeta} deleteRide={deleteRide} />
        : <ActivityIndicator color={colors.accent} style={styles.flex} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.lg },
  bar: { position: 'absolute', left: spacing.md, right: spacing.md, flexDirection: 'row', gap: spacing.sm },
  round: {
    width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.scrim, borderWidth: 1, borderColor: colors.edge,
  },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  expand: { position: 'absolute', right: spacing.md, bottom: 40 },
  mapSwitcher: { position: 'absolute', left: spacing.md, right: spacing.md },
  content: {
    width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: spacing.lg, gap: spacing.md,
  },
  overMap: { marginTop: -26 },
  title: { color: colors.text, fontSize: 25, lineHeight: 30, fontFamily: fonts.medium, letterSpacing: -0.3 },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginTop: 2 },
  date: {
    flexShrink: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14, fontVariant: ['tabular-nums'],
  },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  keyText: { color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 11.5, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.7 },
  heading,
  body,
  analysis: { gap: spacing.xs },
  drawers: { gap: spacing.sm, marginBottom: spacing.sm },
  noRoute: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  noRouteText: { ...body, flex: 1 },
  noteBody: { gap: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.sm },
  overlay: { flex: 1, backgroundColor: colors.backdrop },
  modalContent: { flexGrow: 1, padding: spacing.lg, justifyContent: 'center' },
  dialog: {
    backgroundColor: colors.surface, padding: spacing.xl, gap: spacing.md,
    width: '100%', maxWidth: 540, alignSelf: 'center', borderRadius: radii.lg,
  },
  input: {
    backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.regular, fontSize: 16, padding: spacing.md,
    minHeight: 50, borderRadius: radii.md,
  },
  notes: { minHeight: 112, textAlignVertical: 'top' },
});
