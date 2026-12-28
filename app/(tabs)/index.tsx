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
import { BottomSheet } from '@/components/live/BottomSheet';
import { LiveStatusBar } from '@/components/live/LiveStatusBar';
import { ALL_METRICS, MetricPicker } from '@/components/live/MetricPicker';
import { RideCockpitStrip } from '@/components/live/RideCockpitStrip';
import { BikeNotice, PendingAction, RideDock } from '@/components/live/RideDock';
import {
  ActionButton,
  BATTERY_WARNING_V,
  COOLANT_WARNING_C,
  errorText,
  formatNumber,
  isObdBusy,
  liveAccelMs2,
  liveRpm,
  liveSpeedKmh,
  resultHaptic,
  SegmentedControl,
  SegmentOption,
  shiftLightRpm,
  tapHaptic,
} from '@/components/live/shared';
import { useFloatingHud } from '@/components/live/useFloatingHud';
import { FullScreenMapModal } from '@/components/map/FullScreenMapModal';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import {
  convertDistance,
  convertSpeed,
  convertTemp,
  distanceUnitLabel,
  formatDuration,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { HeatmapMetric, MapStyleId } from '@/types';

type RecordView = 'map' | 'cockpit';

const VIEWS: ReadonlyArray<SegmentOption<RecordView>> = [
  { value: 'map', label: 'Map' },
  { value: 'cockpit', label: 'Cockpit' },
];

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
    obdDevice,
    obdSnapshot,
    autoConnectActive,
    overlaySupported,
    gpsSample,
    liveSample,
    requestLocationPermission,
    recorderState,
    pauseReason,
    activeRideSamples,
    activeRideStats: stats,
    startRide,
    pauseRide,
    resumeRide,
    stayPaused,
    stopRide,
    discardActiveRide,
    markRideHighlight,
    rideHighlightsCount,
    watchState,
    heartRateBpm,
    hrvRrMs,
    hasRrData,
  } = useAppState();
  const units = settings.unitSystem;
  const hud = useFloatingHud();

  const [view, setView] = useState<RecordView>('map');
  const [metric, setMetric] = useState<HeatmapMetric>('speed');
  const [fullMapOpen, setFullMapOpen] = useState(false);
  const [sheet, setSheet] = useState<'finish' | 'noBike' | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const pendingRef = useRef(false);
  const closeSheet = useCallback(() => setSheet(null), []);

  const openBikeSetup = useCallback(
    () => router.navigate({ pathname: '/garage', params: { section: 'bike', at: String(Date.now()) } }),
    [router]
  );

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

  const bikeConnected = obdState === 'connected';
  const demo = bikeConnected && obdDevice?.transport === 'simulator';

  const start = () =>
    runAction('start', async () => {
      tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
      try {
        // With a bike connected GPS is optional. Without one it is all there is to record.
        if (!bikeConnected && !(await requestLocationPermission())) {
          resultHaptic(false);
          Alert.alert(
            'Nothing to record yet',
            'Allow location or connect the bike so the ride has data.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Location settings',
                onPress: () => void Linking.openSettings().catch(() => {}),
              },
              { text: 'Connect bike', onPress: openBikeSetup },
            ]
          );
          return;
        }
        setSaveFailed(false);
        await startRide();
        resultHaptic(true);
      } catch (error) {
        resultHaptic(false);
        Alert.alert('Ride did not start', errorText(error));
      }
    });

  const handleStart = () => {
    if (bikeConnected) void start();
    else {
      tapHaptic();
      setSheet('noBike');
    }
  };

  const finishRide = () =>
    runAction('stop', async () => {
      try {
        const saved = await stopRide();
        setSaveFailed(false);
        resultHaptic(true);
        if (hud.visible) hud.toggle();
        if (saved) router.push(`/ride/${saved.id}`);
      } catch (error) {
        // The recorder pauses itself and keeps the samples when a save fails; match that here.
        console.warn('[Record] Ride save failed', error);
        pauseRide();
        setSaveFailed(true);
        resultHaptic(false);
      }
    });

  const handleFinish = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Medium);
    // A paused ride has already stopped deliberately; only a running one needs a second look.
    if (recorderState === 'recording') setSheet('finish');
    else void finishRide();
  };

  const handleDiscard = () => {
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

  const handleStayPaused = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Medium);
    stayPaused();
  };

  const handleResume = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    resumeRide();
  };

  const handleHighlight = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Heavy);
    markRideHighlight();
  };

  const handleMapStyle = useCallback(
    (mapStyle: MapStyleId) => void updateSettings({ mapStyle }).catch(() => {}),
    [updateSettings]
  );
  const expandMap = useCallback(() => setFullMapOpen(true), []);

  const idle = recorderState === 'idle';
  const recording = recorderState === 'recording';
  const mapSamples = useMemo(() => {
    if (activeRideSamples.length > 0) return activeRideSamples;
    return liveSample ? [liveSample] : [];
  }, [activeRideSamples, liveSample]);

  const speedKmh = liveSpeedKmh(obdSnapshot);
  const rpm = liveRpm(obdSnapshot);
  const accelMs2 = liveAccelMs2(obdSnapshot, liveSample);
  // Recorded stats update once a second; the headline speed must never read above the top speed.
  // Movement while paused is not part of the ride, so it does not count.
  const recordedTop = stats.hasObdData ? stats.topSpeedKmh : null;
  const topSpeedKmh =
    recording && speedKmh !== null ? Math.max(recordedTop ?? 0, speedKmh) : recordedTop;

  const watchConnected = watchState === 'connected';
  const rideHasHr = stats.avgHeartRateBpm != null;
  const rideHasRr = hasRrData || stats.hasRrData === true;
  const unavailable = useMemo<Partial<Record<HeatmapMetric, string>>>(
    () => ({
      ...(watchConnected || rideHasHr ? {} : { hr: 'Connect your watch in Garage' }),
      ...(rideHasRr
        ? {}
        : { hrv: watchConnected ? 'Your watch app sends BPM only' : 'Needs a watch app that sends RR intervals' }),
    }),
    [watchConnected, rideHasHr, rideHasRr]
  );
  const availableMetrics = useMemo(
    () => ALL_METRICS.filter((option) => unavailable[option] === undefined),
    [unavailable]
  );

  const bikeNotice: BikeNotice = demo
    ? { kind: 'demo', text: 'Demo telemetry from the Virtual Scrambler' }
    : bikeConnected
      ? { kind: 'ready', text: 'Bike connected' }
      : isObdBusy(obdState)
        ? { kind: 'busy', text: 'Connecting to bike…' }
        : {
            kind: 'missing',
            text: autoConnectActive
              ? 'Waiting for bike. Speed and RPM need it.'
              : 'Speed and RPM need the bike connected',
          };
  const recordingNote = demo
    ? 'Demo'
    : !bikeConnected
      ? 'Route only, no bike data'
      : gpsSample === null
        ? 'Without route'
        : null;

  const { coolantTempC, batteryVoltage, throttlePct } = obdSnapshot;
  const hot = coolantTempC !== null && coolantTempC >= COOLANT_WARNING_C;
  const lowBattery = batteryVoltage !== null && batteryVoltage < BATTERY_WARNING_V;

  const viewSwitch = (
    <SegmentedControl options={VIEWS} value={view} onChange={setView} style={styles.viewSwitch} />
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <View style={styles.topBar}>
        <LiveStatusBar>
          {overlaySupported && (
            <Pressable
              onPress={hud.toggle}
              hitSlop={6}
              accessibilityRole="switch"
              accessibilityLabel="Float HUD over other apps"
              accessibilityState={{ checked: hud.visible }}
              style={({ pressed }) => [
                styles.hudButton,
                hud.visible && styles.hudButtonOn,
                pressed && styles.pressed,
              ]}
            >
              <FloatHudIcon size={16} color={hud.visible ? colors.primaryText : colors.accent} />
              <Text
                style={[styles.hudText, hud.visible && styles.hudTextOn]}
                maxFontSizeMultiplier={1.15}
              >
                HUD
              </Text>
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
            <View style={styles.metricPicker}>
              <MetricPicker metric={metric} units={units} onChange={setMetric} unavailable={unavailable} />
            </View>
          </View>
          <RideCockpitStrip
            speedKmh={speedKmh}
            rpm={rpm}
            accelMs2={accelMs2}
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
          {viewSwitch}
          <View style={styles.dial}>
            <Tachometer
              rpm={rpm}
              speedKmh={speedKmh}
              throttlePct={bikeConnected ? throttlePct : null}
              redlineRpm={settings.bikeProfile.redlineRpm}
              redZoneRpm={settings.bikeProfile.shiftLightRpm}
              shiftLightRpm={shiftLightRpm(settings)}
              units={units}
              size={Math.min(width - spacing.lg * 3, Math.max(210, Math.min(320, height - 612)))}
            />
          </View>
          <GForce
            accelMs2={accelMs2}
            maxAccelMs2={stats.maxAccelMs2}
            maxDecelMs2={stats.maxDecelMs2}
          />
          <MetricStrip
            columns={3}
            style={styles.panel}
            metrics={[
              {
                label: hot ? 'Running hot' : 'Coolant',
                value: formatNumber(
                  bikeConnected && coolantTempC !== null ? convertTemp(coolantTempC, units) : null
                ),
                unit: tempUnitLabel(units),
                color: hot ? colors.red : undefined,
              },
              {
                label: lowBattery ? 'Low battery' : 'Battery',
                value: formatNumber(bikeConnected ? batteryVoltage : null, 1),
                unit: 'V',
                color: lowBattery ? colors.amber : undefined,
              },
              { label: 'Throttle', value: formatNumber(bikeConnected ? throttlePct : null), unit: '%' },
              ...(watchConnected
                ? [
                    { label: '♥ HR', value: formatNumber(heartRateBpm), unit: 'bpm', color: colors.hr },
                    { label: 'RR', value: formatNumber(hrvRrMs), unit: 'ms' },
                  ]
                : []),
              { label: 'Time', value: formatDuration(stats.durationMs) },
              {
                label: 'Distance',
                value: formatNumber(convertDistance(stats.distanceKm, units), 1),
                unit: distanceUnitLabel(units),
              },
              {
                label: 'Top speed',
                value: formatNumber(topSpeedKmh === null ? null : convertSpeed(topSpeedKmh, units)),
                unit: speedUnitLabel(units),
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
        saveFailed={saveFailed}
        highlights={rideHighlightsCount}
        bike={bikeNotice}
        recordingNote={recordingNote}
        onOpenBike={openBikeSetup}
        onStart={handleStart}
        onPause={handlePause}
        onResume={handleResume}
        onStayPaused={handleStayPaused}
        onHighlight={handleHighlight}
        onFinish={handleFinish}
        onKeepRide={() => setSaveFailed(false)}
        onDiscard={handleDiscard}
      />

      <BottomSheet
        visible={sheet === 'finish'}
        onClose={closeSheet}
        title="Finish this ride?"
        subtitle={`${formatDuration(stats.durationMs)} · ${formatNumber(convertDistance(stats.distanceKm, units), 1)} ${distanceUnitLabel(units)}. Recording stops and the ride is saved.`}
      >
        <ActionButton
          label="Finish & save"
          variant="primary"
          size="lg"
          onPress={() => {
            closeSheet();
            void finishRide();
          }}
        />
        <ActionButton label="Keep riding" size="lg" onPress={closeSheet} />
      </BottomSheet>

      <BottomSheet
        visible={sheet === 'noBike'}
        onClose={closeSheet}
        title="Bike not connected"
        subtitle="Route only saves your path and elevation. Speed, RPM and acceleration stay empty until the bike connects."
      >
        <ActionButton
          label="Connect bike"
          variant="primary"
          size="lg"
          onPress={() => {
            closeSheet();
            openBikeSetup();
          }}
        />
        <ActionButton
          label="Record route only"
          size="lg"
          onPress={() => {
            closeSheet();
            void start();
          }}
        />
      </BottomSheet>

      <FullScreenMapModal
        visible={fullMapOpen}
        onClose={() => setFullMapOpen(false)}
        title={idle ? 'Map' : 'Current ride'}
        samples={mapSamples}
        metric={metric}
        onChangeMetric={setMetric}
        availableMetrics={availableMetrics}
        units={units}
        mapStyle={settings.mapStyle}
        onChangeMapStyle={handleMapStyle}
        followLatest
        liveHud={{
          speedKmh,
          rpm,
          heartRateBpm: watchConnected ? heartRateBpm : null,
          distanceKm: stats.distanceKm,
          durationMs: stats.durationMs,
          recording,
          autoPaused: pauseReason === 'auto',
          manualPaused: pauseReason === 'manual',
          highlightCount: rideHighlightsCount,
          onPauseResume: recording ? handlePause : handleResume,
          onMarkHighlight: handleHighlight,
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  hudButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 11,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  hudButtonOn: {
    borderColor: colors.accentBright,
    backgroundColor: colors.accent,
    shadowColor: colors.accent,
    shadowOpacity: 0.9,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 10,
  },
  hudText: { color: colors.accent, fontSize: 12, fontWeight: '800' },
  hudTextOn: { color: colors.primaryText },
  pressed: { opacity: 0.7 },
  viewSwitch: { width: 176 },
  map: { flex: 1, minHeight: 220 },
  mapSwitch: { position: 'absolute', top: 10, left: spacing.md },
  metricPicker: { position: 'absolute', left: spacing.md, bottom: 24, alignItems: 'flex-start' },
  cockpit: { flex: 1 },
  cockpitContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    gap: spacing.md,
  },
  dial: { alignItems: 'center' },
  panel: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
});
