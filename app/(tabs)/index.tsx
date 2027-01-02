import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, LayoutChangeEvent, Linking, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { TachometerGauge } from '@/components/gauges/TachometerGauge';
import { TripTray } from '@/components/gauges/TripTray';
import { BottomSheet } from '@/components/live/BottomSheet';
import { LiveStatusBar } from '@/components/live/LiveStatusBar';
import { MapCapsule } from '@/components/live/MapCapsule';
import { rideNotice } from '@/components/live/rideAlerts';
import { PendingAction, RideDock, RideView } from '@/components/live/RideDock';
import { RideNoticeBar } from '@/components/live/RideNoticeBar';
import {
  ActionButton,
  errorText,
  formatNumber,
  liveRpm,
  liveSpeedKmh,
  resultHaptic,
  shiftLightRpm,
  tapHaptic,
} from '@/components/live/shared';
import { useFloatingHud } from '@/components/live/useFloatingHud';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import { convertTemp, tempUnitLabel } from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { estimateGear } from '@/telemetry/gearEstimator';
import { colors, RIDE_MARGIN, spacing } from '@/theme/colors';
import type { TelemetrySample } from '@/types';

/** Past this the dial stops growing, so a tablet still shows an instrument and not a wall clock. */
const MAX_DIAL = 460;

// App state changes several times a second (every ECU reply); these only redraw on new values.
const Dial = React.memo(TachometerGauge);
const LiveMap = React.memo(RideMapOverlay);

/** Darkens the map under the status row and under the dock, so both stay readable over any tile. */
const Vignette = React.memo(function Vignette() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="vignette" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.bg} stopOpacity="0.92" />
            <Stop offset="0.22" stopColor={colors.bg} stopOpacity="0" />
            <Stop offset="0.74" stopColor={colors.bg} stopOpacity="0" />
            <Stop offset="1" stopColor={colors.bg} stopOpacity="0.92" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#vignette)" />
      </Svg>
    </View>
  );
});

export default function RideScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    ready,
    settings,
    obdState,
    obdDevice,
    obdSnapshot,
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
  } = useAppState();
  const units = settings.unitSystem;
  const bikeProfile = settings.bikeProfile;
  const hud = useFloatingHud();

  const [view, setView] = useState<RideView>('dial');
  const [askNoBike, setAskNoBike] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [dialArea, setDialArea] = useState({ width: 0, height: 0 });
  const pendingRef = useRef(false);

  // The map boots on first use and then stays alive behind the dial, so switching is instant.
  const [mapOpened, setMapOpened] = useState(false);
  const mapOpacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(mapOpacity, {
      toValue: view === 'map' ? 1 : 0, duration: 220, useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [view, mapOpacity]);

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
          Alert.alert('Nothing to record yet', 'Allow location or connect the bike so the ride has data.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Location settings', onPress: () => void Linking.openSettings().catch(() => {}) },
            { text: 'Connect bike', onPress: openBikeSetup },
          ]);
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
      setAskNoBike(true);
    }
  };

  const handleFinish = () => {
    tapHaptic(Haptics.ImpactFeedbackStyle.Medium);
    void runAction('stop', async () => {
      try {
        const saved = await stopRide();
        setSaveFailed(false);
        setView('dial');
        resultHaptic(true);
        if (saved) router.push(`/ride/${saved.id}`);
      } catch (error) {
        // The recorder pauses itself and keeps the samples when a save fails; match that here.
        console.warn('[Ride] Save failed', error);
        pauseRide();
        setSaveFailed(true);
        resultHaptic(false);
      }
    });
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
              setSaveFailed(false);
            } catch (error) {
              Alert.alert('Ride not discarded', errorText(error));
            }
          }),
      },
    ]);
  };

  const withHaptic = (style: Haptics.ImpactFeedbackStyle, action: () => void) => () => {
    tapHaptic(style);
    action();
  };
  const toggleView = () => {
    tapHaptic();
    setMapOpened(true);
    setView((current) => (current === 'dial' ? 'map' : 'dial'));
  };

  const recording = recorderState === 'recording';
  const paused = recorderState === 'paused';
  const mapSamples = useMemo(() => {
    if (activeRideSamples.length > 0) return activeRideSamples;
    return liveSample ? [liveSample] : [];
  }, [activeRideSamples, liveSample]);
  // A hidden map keeps its last picture instead of redrawing once a second behind the dial.
  const shownSamples = useRef<TelemetrySample[]>(mapSamples);
  if (view === 'map') shownSamples.current = mapSamples;

  const speedKmh = liveSpeedKmh(obdSnapshot);
  const rpm = liveRpm(obdSnapshot);
  const gear = recording ? estimateGear(speedKmh, rpm, bikeProfile) : null;
  const shiftRpm = shiftLightRpm(settings);

  const { coolantTempC, batteryVoltage } = obdSnapshot;
  const notice = rideNotice({
    recorderState,
    pauseReason,
    saveFailed: saveFailed && paused,
    bikeConnected,
    bikeSeenThisRide: stats.hasObdData,
    coolantTempC,
    coolantText: coolantTempC === null
      ? '' : `${formatNumber(convertTemp(coolantTempC, units))} ${tempUnitLabel(units)}`,
    batteryVoltage,
  });
  const noticeAction = pending !== null || !notice ? null
    : notice.kind === 'autoPaused' ? { label: 'Stay paused', onPress: withHaptic(Haptics.ImpactFeedbackStyle.Medium, stayPaused) }
      : notice.kind === 'paused' ? { label: 'Discard ride', onPress: handleDiscard } : null;

  /** What this recording lacks, or that it is not a real ride. */
  const note = demo ? 'Demo telemetry'
    : recording && !bikeConnected ? 'Route only'
      : recording && gpsSample === null ? 'Without route' : null;

  const dialSize = Math.floor(Math.min(dialArea.width, dialArea.height, MAX_DIAL));
  const measureDial = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setDialArea((current) => (current.width === width && current.height === height ? current : { width, height }));
  };
  const idle = recorderState === 'idle';

  return (
    <View style={styles.screen}>
      {mapOpened && (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: mapOpacity }]}
          pointerEvents={view === 'map' ? 'auto' : 'none'}>
          <LiveMap samples={shownSamples.current} units={units} mapStyle={settings.mapStyle} followLatest
            height="100%" borderless showLegend={false} showStylePicker={false} controls="recenter"
            bottomInset={insets.bottom + 96} />
          <Vignette />
        </Animated.View>
      )}

      <View style={[styles.column, { paddingTop: insets.top }]} pointerEvents="box-none">
        <View style={styles.topBar}>
          <LiveStatusBar note={note} />
        </View>

        {view === 'dial' ? (
          <>
            <RideNoticeBar notice={notice} highlights={rideHighlightsCount} action={noticeAction} />
            <View style={styles.dialArea} onLayout={measureDial}>
              {dialSize > 0 && (
                <Dial rpm={rpm} speedKmh={speedKmh} gear={gear} redlineRpm={bikeProfile.redlineRpm}
                  shiftLightRpm={shiftRpm} units={units} size={dialSize}
                  pausedHint={!paused ? null : pauseReason === 'auto' ? 'Starts again with the ignition' : 'Resume when you are ready'} />
              )}
            </View>
            <View style={styles.tray}>
              <TripTray durationMs={stats.durationMs} distanceKm={stats.distanceKm} units={units}
                heartRateBpm={watchState === 'connected' ? heartRateBpm : null} />
            </View>
          </>
        ) : (
          <>
            <MapCapsule speedKmh={speedKmh} rpm={paused ? null : rpm} gear={gear}
              redlineRpm={bikeProfile.redlineRpm} shiftLightRpm={shiftRpm} units={units} />
            <View style={styles.mapNotice} pointerEvents="box-none">
              <RideNoticeBar notice={notice} highlights={rideHighlightsCount} action={noticeAction} />
            </View>
            <View style={styles.mapWindow} pointerEvents="none" />
          </>
        )}

        <RideDock ready={ready} view={view} recorderState={recorderState} pending={pending}
          saveFailed={saveFailed} highlights={rideHighlightsCount}
          hud={{ supported: overlaySupported, visible: hud.visible }}
          // While idle the tab bar sits below and already clears the gesture area.
          bottomInset={idle ? spacing.md : insets.bottom + 14}
          onToggleView={toggleView} onToggleHud={hud.toggle} onStart={handleStart}
          onPause={withHaptic(Haptics.ImpactFeedbackStyle.Medium, pauseRide)}
          onResume={withHaptic(Haptics.ImpactFeedbackStyle.Heavy, resumeRide)}
          onHighlight={withHaptic(Haptics.ImpactFeedbackStyle.Heavy, markRideHighlight)}
          onFinish={handleFinish} onKeepRide={() => setSaveFailed(false)} />
      </View>

      <BottomSheet
        visible={askNoBike}
        onClose={() => setAskNoBike(false)}
        title="Bike not connected"
        subtitle="Route only saves your path and elevation. Speed, RPM and acceleration stay empty until the bike connects."
      >
        <ActionButton
          label="Connect bike"
          variant="primary"
          size="lg"
          onPress={() => {
            setAskNoBike(false);
            openBikeSetup();
          }}
        />
        <ActionButton
          label="Record route only"
          size="lg"
          onPress={() => {
            setAskNoBike(false);
            void start();
          }}
        />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  column: { flex: 1 },
  topBar: { paddingLeft: RIDE_MARGIN + 8, paddingRight: RIDE_MARGIN },
  dialArea: {
    flex: 1, alignItems: 'center', justifyContent: 'center', marginHorizontal: RIDE_MARGIN,
    marginVertical: spacing.sm,
  },
  tray: { marginHorizontal: RIDE_MARGIN, marginBottom: 2 },
  mapNotice: { paddingTop: spacing.sm },
  mapWindow: { flex: 1 },
});
