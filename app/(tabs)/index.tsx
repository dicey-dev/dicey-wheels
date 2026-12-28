import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ScramblerTachometer } from '@/components/gauges/ScramblerTachometer';
import { GForceBar } from '@/components/gauges/TelemetryCard';
import { FloatHudIcon } from '@/components/icons/DiceyIcons';
import { HeartRateChip, LiveStatusBar } from '@/components/live/LiveStatusBar';
import { RideCockpitStrip } from '@/components/live/RideCockpitStrip';
import { PendingAction, RideDock } from '@/components/live/RideDock';
import {
  COOLANT_WARNING_C,
  errorText,
  formatLean,
  formatNumber,
  liveSpeedKmh,
  resultHaptic,
  SegmentedControl,
  SegmentOption,
  tachShiftRpm,
  tapHaptic,
  useSimulatorLauncher,
} from '@/components/live/shared';
import { FullScreenMapModal } from '@/components/map/FullScreenMapModal';
import { getMetricLegend } from '@/components/map/heatmapUtils';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import {
  convertDistance,
  convertSpeed,
  convertTemp,
  distanceUnitLabel,
  formatDuration,
  speedUnitLabel,
} from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { HeatmapMetric, MapStyleId, UnitSystem } from '@/types';

type RecordView = 'map' | 'cockpit';

const VIEWS: ReadonlyArray<SegmentOption<RecordView>> = [
  { value: 'map', label: 'Map' },
  { value: 'cockpit', label: 'Cockpit' },
];

const METRIC_LABELS: Record<HeatmapMetric, string> = {
  speed: 'Speed',
  accel: 'Accel',
  rpm: 'RPM',
  throttle: 'Throttle',
  coolant: 'Coolant',
  hr: 'Heart Rate',
  hrv: 'HRV (RR)',
};
const QUICK_METRICS: HeatmapMetric[] = ['speed', 'accel', 'rpm'];

// App state changes several times a second (every ECU reply); these only redraw on new values.
const Tachometer = React.memo(ScramblerTachometer);
const GForce = React.memo(GForceBar);
const LiveMap = React.memo(RideMapOverlay);

export default function RecordRideScreen() {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const {
    ready,
    settings,
    updateSettings,
    obdState,
    obdSnapshot,
    connectSimulator,
    overlaySupported,
    overlayPermissionGranted,
    overlayVisible,
    toggleOverlay,
    requestOverlayPermission,
    liveSample,
    requestLocationPermission,
    recorderState,
    pauseReason,
    activeRideSamples,
    activeRideStats: stats,
    startRide,
    pauseRide,
    resumeRide,
    stopRide,
    discardActiveRide,
    markRideHighlight,
    rideHighlightsCount,
  } = useAppState();
  const units = settings.unitSystem;

  const [view, setView] = useState<RecordView>('map');
  const [metric, setMetric] = useState<HeatmapMetric>('speed');
  const [fullMapOpen, setFullMapOpen] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const pendingRef = useRef(false);
  const { launching, launch } = useSimulatorLauncher(connectSimulator);

  const openGarage = useCallback(() => router.push('/garage'), [router]);

  /** Runs one ride action at a time so a double tap cannot start or stop twice. */
  const runAction = async (action: PendingAction, task: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(action);
    try {
      await task();
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  };

  const handleStart = () =>
    runAction('start', async () => {
      tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
      try {
        if (obdState !== 'connected' && !(await requestLocationPermission())) {
          resultHaptic(false);
          Alert.alert(
            'Nothing to record yet',
            'Allow location or connect an OBD adapter so the ride has data.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Location settings',
                onPress: () => void Linking.openSettings().catch(() => {}),
              },
              { text: 'Connect OBD', onPress: openGarage },
            ]
          );
          return;
        }
        await startRide();
        resultHaptic(true);
      } catch (error) {
        resultHaptic(false);
        Alert.alert('Ride did not start', errorText(error));
      }
    });

  const finishRide = () =>
    runAction('stop', async () => {
      try {
        const saved = await stopRide();
        resultHaptic(true);
        if (saved) router.push(`/ride/${saved.id}`);
      } catch (error) {
        // The recorder pauses itself and keeps the samples when a save fails; match that here.
        pauseRide();
        resultHaptic(false);
        Alert.alert(
          'Ride not saved yet',
          `Your ride is paused and still in memory. Tap Stop & Save to try again.\n\n${errorText(error)}`
        );
      }
    });

  const handleStop = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Medium);
    // A manual pause is already a deliberate step. An automatic one is just a red light, so ask.
    if (pauseReason === 'manual') {
      void finishRide();
      return;
    }
    Alert.alert('Finish this ride?', 'Recording stops and the ride is saved.', [
      { text: 'Keep riding', style: 'cancel' },
      { text: 'Stop & save', onPress: () => void finishRide() },
    ]);
  };

  const handleDiscard = () => {
    tapHaptic();
    Alert.alert('Discard this ride?', 'The recorded route and telemetry are deleted for good.', [
      { text: 'Keep ride', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () =>
          void runAction('discard', async () => {
            try {
              await discardActiveRide();
            } catch (error) {
              Alert.alert('Ride not discarded', errorText(error));
            }
          }),
      },
    ]);
  };

  const handlePause = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Medium);
    pauseRide();
  };

  const handleResume = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    resumeRide();
  };

  const handleHighlight = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    markRideHighlight();
  };

  const handleFloatHud = async () => {
    tapHaptic();
    if (!overlayPermissionGranted && !overlayVisible) {
      Alert.alert(
        'Float the HUD over other apps',
        'Android needs you to allow Dicey Wheels to draw over other apps. Turn it on, come back and tap again.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Allow', onPress: () => void requestOverlayPermission().catch(() => {}) },
        ]
      );
      return;
    }
    try {
      await toggleOverlay();
    } catch (error) {
      Alert.alert('Floating HUD is not available', errorText(error));
    }
  };

  const handleMapStyle = useCallback(
    (mapStyle: MapStyleId) => void updateSettings({ mapStyle }).catch(() => {}),
    [updateSettings]
  );
  const expandMap = useCallback(() => setFullMapOpen(true), []);

  const idle = recorderState === 'idle';
  const mapSamples = useMemo(() => {
    if (activeRideSamples.length > 0) return activeRideSamples;
    return liveSample ? [liveSample] : [];
  }, [activeRideSamples, liveSample]);

  const speedKmh = liveSpeedKmh(obdSnapshot, liveSample, settings.calibration.speedSource);
  // Recorded stats update once a second; the headline speed must never read above TOP. Movement
  // while paused is not part of the ride, so it does not count.
  const topSpeedKmh =
    recorderState === 'recording' ? Math.max(stats.topSpeedKmh, speedKmh) : stats.topSpeedKmh;
  const gear = liveSample?.gear ?? null;
  const coolantC = obdSnapshot.coolantTempC;
  const hot = coolantC !== null && coolantC >= COOLANT_WARNING_C;
  const speed = (kmh: number) => formatNumber(convertSpeed(kmh, units));

  const viewSwitch = (
    <SegmentedControl options={VIEWS} value={view} onChange={setView} style={styles.viewSwitch} />
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <View style={styles.topBar}>
        <LiveStatusBar showHeartRate={view === 'map'}>
          {overlaySupported && (
            <Pressable
              onPress={() => void handleFloatHud()}
              hitSlop={6}
              accessibilityRole="switch"
              accessibilityLabel="Float HUD over other apps"
              accessibilityState={{ checked: overlayVisible }}
              style={({ pressed }) => [
                styles.hudButton,
                overlayVisible && styles.hudButtonOn,
                pressed && styles.pressed,
              ]}
            >
              <FloatHudIcon size={20} color={overlayVisible ? colors.textInverse : colors.text} />
            </Pressable>
          )}
        </LiveStatusBar>
      </View>

      {view === 'map' ? (
        <>
          <View style={styles.map}>
            <LiveMap
              samples={mapSamples}
              metric={metric}
              units={units}
              mapStyle={settings.mapStyle}
              onChangeMapStyle={handleMapStyle}
              onExpandPress={expandMap}
              followLatest
              height="100%"
              borderless
              showLegend={false}
            />
            <View style={styles.mapSwitch}>{viewSwitch}</View>
            {!idle && <MapMetricPicker metric={metric} units={units} onChange={setMetric} />}
          </View>
          <RideCockpitStrip
            speedKmh={speedKmh}
            rpm={obdSnapshot.rpm}
            gear={gear}
            accelG={liveSample?.accelG ?? 0}
            durationMs={stats.durationMs}
            distanceKm={stats.distanceKm}
            topSpeedKmh={topSpeedKmh}
            settings={settings}
          />
        </>
      ) : (
        <ScrollView
          style={styles.cockpit}
          contentContainerStyle={styles.cockpitContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.cockpitTop}>
            {viewSwitch}
            <HeartRateChip />
          </View>
          <View style={styles.dial}>
            <Tachometer
              rpm={obdSnapshot.rpm}
              speedKmh={speedKmh}
              gear={gear}
              throttlePct={obdSnapshot.throttlePct}
              redlineRpm={settings.bikeProfile.redlineRpm}
              shiftLightRpm={tachShiftRpm(settings)}
              units={units}
              size={Math.min(width - spacing.lg * 4, Math.max(200, Math.min(280, height - 568)))}
            />
          </View>
          <GForce
            accelMs2={liveSample?.accelMs2 ?? 0}
            maxAccelMs2={stats.maxAccelMs2}
            maxDecelMs2={stats.maxDecelMs2}
          />
          <MetricStrip
            columns={2}
            size="lg"
            style={styles.panel}
            metrics={[
              { label: 'Duration', value: formatDuration(stats.durationMs) },
              {
                label: 'Distance',
                value: formatNumber(convertDistance(stats.distanceKm, units), 2),
                unit: distanceUnitLabel(units),
              },
              {
                label: 'Avg / Top',
                value: `${speed(stats.avgSpeedKmh)} / ${speed(topSpeedKmh)}`,
                unit: speedUnitLabel(units),
              },
              {
                label: hot ? 'Running hot / Lean' : 'Coolant / Lean',
                value: `${
                  coolantC === null
                    ? '—'
                    : `${formatNumber(convertTemp(coolantC, units))}°`
                } / ${formatLean(liveSample?.leanAngleDeg).replace(' ', '')}`,
                color: hot ? colors.red : undefined,
              },
            ]}
          />
        </ScrollView>
      )}

      <RideDock
        ready={ready}
        recorderState={recorderState}
        pauseReason={pauseReason}
        pending={pending}
        highlights={rideHighlightsCount}
        onSimulate={obdState === 'disconnected' || obdState === 'error' ? launch : null}
        simulating={launching}
        onStart={() => void handleStart()}
        onPause={handlePause}
        onResume={handleResume}
        onHighlight={handleHighlight}
        onStop={handleStop}
        onDiscard={handleDiscard}
      />

      <FullScreenMapModal
        visible={fullMapOpen}
        onClose={() => setFullMapOpen(false)}
        title={idle ? 'Map' : 'Current ride'}
        samples={mapSamples}
        metric={metric}
        onChangeMetric={setMetric}
        units={units}
        mapStyle={settings.mapStyle}
        onChangeMapStyle={handleMapStyle}
        followLatest
        liveHud={{
          speedKmh,
          rpm: obdSnapshot.rpm,
          distanceKm: stats.distanceKm,
          durationMs: stats.durationMs,
          recording: recorderState === 'recording',
          autoPaused: pauseReason === 'auto',
          highlightCount: rideHighlightsCount,
        }}
      />
    </SafeAreaView>
  );
}

/** Route colouring and its key, tucked into the map's bottom-left corner. */
const MapMetricPicker = React.memo(function MapMetricPicker({
  metric,
  units,
  onChange,
}: {
  metric: HeatmapMetric;
  units: UnitSystem;
  onChange: (metric: HeatmapMetric) => void;
}) {
  // The full-screen map offers more metrics; keep whichever one was picked there visible here.
  const options = QUICK_METRICS.includes(metric) ? QUICK_METRICS : [...QUICK_METRICS, metric];
  return (
    <View style={styles.metricPicker}>
      <View style={styles.legend} pointerEvents="none">
        {getMetricLegend(metric, units).stops.map((stop) => (
          <View key={stop.label} style={styles.legendStop}>
            <View style={[styles.legendDot, { backgroundColor: stop.color }]} />
            <Text style={styles.legendText} maxFontSizeMultiplier={1.1}>
              {stop.label}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.metricRow}>
        {options.map((option) => {
          const selected = option === metric;
          return (
            <Pressable
              key={option}
              onPress={() => {
                tapHaptic();
                onChange(option);
              }}
              hitSlop={{ top: 6, bottom: 6 }}
              accessibilityRole="radio"
              accessibilityLabel={`Colour route by ${METRIC_LABELS[option]}`}
              accessibilityState={{ checked: selected }}
              style={[styles.metricChip, selected && styles.metricChipOn]}
            >
              <Text
                style={[styles.metricText, selected && styles.metricTextOn]}
                maxFontSizeMultiplier={1.1}
              >
                {METRIC_LABELS[option]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  hudButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  hudButtonOn: { backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  viewSwitch: { width: 176 },
  map: { flex: 1, minHeight: 220 },
  mapSwitch: { position: 'absolute', top: 8, left: spacing.md },
  metricPicker: {
    position: 'absolute',
    left: spacing.md,
    bottom: 24,
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  legend: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.scrim,
  },
  legendStop: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { color: colors.text, fontSize: 11, fontVariant: ['tabular-nums'] },
  metricRow: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.scrim,
  },
  metricChip: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
  },
  metricChipOn: { backgroundColor: colors.surfaceHighlight },
  metricText: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  metricTextOn: { color: colors.accentBright, fontWeight: '700' },
  cockpit: { flex: 1 },
  cockpitContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    gap: spacing.lg,
  },
  cockpitTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginLeft: -spacing.xs,
  },
  dial: { alignItems: 'center' },
  panel: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.lg },
});
