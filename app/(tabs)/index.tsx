import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { ScramblerTachometer } from '@/components/gauges/ScramblerTachometer';
import { GForceBar } from '@/components/gauges/TelemetryCard';
import {
  ActionButton,
  COOLANT_WARNING_C,
  errorText,
  formatLean,
  formatNumber,
  formatSigned,
  GpsStatusPill,
  ObdStatusPill,
  resultHaptic,
  SegmentedControl,
  SegmentOption,
  tachShiftRpm,
  tapHaptic,
  useSimulatorLauncher,
} from '@/components/live/shared';
import { RideMapOverlay } from '@/components/map/RideMapOverlay';
import {
  convertDistance,
  convertSpeed,
  convertTemp,
  distanceUnitLabel,
  formatDuration,
  GRAVITY_MS2,
  speedUnitLabel,
  tempUnitLabel,
} from '@/config/bikeProfile';
import { useAppState } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { HeatmapMetric, RideStats, UnitSystem } from '@/types';

type QuickMetric = Extract<HeatmapMetric, 'speed' | 'accel' | 'rpm'>;
type PendingAction = 'start' | 'stop' | 'discard';

const MAP_METRICS: ReadonlyArray<SegmentOption<QuickMetric>> = [
  { value: 'speed', label: 'Speed' },
  { value: 'accel', label: 'Accel' },
  { value: 'rpm', label: 'RPM' },
];

// App state changes several times a second (every ECU reply); these only redraw on new values.
const Tachometer = React.memo(ScramblerTachometer);
const GForce = React.memo(GForceBar);
const LiveMap = React.memo(RideMapOverlay);

export default function RecordRideScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const {
    ready,
    settings,
    obdState,
    obdDevice,
    obdSnapshot,
    connectSimulator,
    gpsSample,
    gpsStatus,
    liveSample,
    requestLocationPermission,
    recorderState,
    activeRideSamples,
    activeRideStats,
    startRide,
    pauseRide,
    resumeRide,
    stopRide,
    discardActiveRide,
  } = useAppState();
  const units = settings.unitSystem;

  const [metric, setMetric] = useState<QuickMetric>('speed');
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
    // Pausing first is already a deliberate step, so only an active recording asks.
    if (recorderState === 'paused') {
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

  const idle = recorderState === 'idle';
  const mapSamples = useMemo(() => {
    if (activeRideSamples.length > 0) return activeRideSamples;
    return liveSample ? [liveSample] : [];
  }, [activeRideSamples, liveSample]);

  // The ECU snapshot refreshes faster than the fused 1 Hz sample, so prefer it for the dial.
  const speedKmh = obdSnapshot.speedKmh ?? liveSample?.speedKmh ?? 0;
  const coolantC = obdSnapshot.coolantTempC;
  const tachSize = Math.min(215, width - spacing.md * 2 - spacing.sm - 104);
  const showDemoBanner = idle && (obdState === 'disconnected' || obdState === 'error');

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <ObdStatusPill
          state={obdState}
          device={obdDevice}
          batteryVoltage={obdSnapshot.batteryVoltage}
          onPress={openGarage}
          style={styles.obdPill}
        />
        <GpsStatusPill
          status={gpsStatus}
          accuracyM={gpsSample?.accuracyM ?? null}
          requestLocationPermission={requestLocationPermission}
          style={styles.gpsPill}
        />
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {showDemoBanner && (
          <ActionButton
            label="Try Virtual Scrambler 400X"
            icon="game-controller"
            variant="cyan"
            busy={launching}
            onPress={launch}
          />
        )}

        <View style={styles.hero}>
          <Tachometer
            rpm={obdSnapshot.rpm}
            speedKmh={speedKmh}
            gear={liveSample?.gear ?? null}
            throttlePct={obdSnapshot.throttlePct}
            redlineRpm={settings.bikeProfile.redlineRpm}
            shiftLightRpm={tachShiftRpm(settings)}
            units={units}
            size={tachSize}
          />
          <PeakColumn stats={activeRideStats} />
        </View>

        <GForce
          accelMs2={liveSample?.accelMs2 ?? 0}
          maxAccelMs2={activeRideStats.maxAccelMs2}
          maxDecelMs2={activeRideStats.maxDecelMs2}
        />

        <RideStatsGrid
          stats={activeRideStats}
          leanDeg={liveSample ? Math.round(liveSample.leanAngleDeg) : null}
          coolantC={coolantC}
          units={units}
        />

        <SegmentedControl options={MAP_METRICS} value={metric} onChange={setMetric} />
        <LiveMap
          samples={mapSamples}
          metric={metric}
          units={units}
          height={210}
          followLatest
          showLegend
        />
      </ScrollView>

      <View style={styles.actionBar}>
        {idle ? (
          <ActionButton
            label={ready ? 'START RIDE' : 'PREPARING'}
            icon="play"
            variant="primary"
            size="lg"
            busy={!ready || pending === 'start'}
            onPress={() => void handleStart()}
          />
        ) : (
          <>
            <View style={styles.recordingRow}>
              <View
                style={[
                  styles.recordingDot,
                  { backgroundColor: recorderState === 'recording' ? colors.red : colors.amber },
                ]}
              />
              <Text style={styles.recordingText}>
                {recorderState === 'recording' ? 'RECORDING' : 'PAUSED'}
              </Text>
              {recorderState === 'paused' && (
                <ActionButton
                  label="Discard"
                  icon="trash-outline"
                  variant="ghost"
                  busy={pending === 'discard'}
                  disabled={pending !== null}
                  onPress={handleDiscard}
                  style={styles.discard}
                />
              )}
            </View>
            <View style={styles.actionRow}>
              {recorderState === 'recording' ? (
                <ActionButton
                  label="PAUSE"
                  icon="pause"
                  size="lg"
                  disabled={pending !== null}
                  onPress={handlePause}
                  style={styles.actionHalf}
                />
              ) : (
                <ActionButton
                  label="RESUME"
                  icon="play"
                  variant="primary"
                  size="lg"
                  disabled={pending !== null}
                  onPress={handleResume}
                  style={styles.actionHalf}
                />
              )}
              <ActionButton
                label="STOP & SAVE"
                icon="stop"
                variant="danger"
                size="lg"
                busy={pending === 'stop'}
                disabled={pending !== null}
                onPress={handleStop}
                style={styles.actionStop}
              />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const PeakColumn = React.memo(function PeakColumn({ stats }: { stats: RideStats }) {
  const recorded = stats.sampleCount > 0;
  const g = (ms2: number) => (recorded ? `${(ms2 / GRAVITY_MS2).toFixed(2)} G` : 'm/s²');
  return (
    <View style={styles.peaks}>
      <PeakTile
        label="PEAK ACCEL"
        value={recorded ? formatSigned(stats.maxAccelMs2) : '—'}
        detail={g(stats.maxAccelMs2)}
        color={colors.green}
      />
      <PeakTile
        label="PEAK BRAKE"
        value={recorded ? formatSigned(-stats.maxDecelMs2) : '—'}
        detail={g(stats.maxDecelMs2)}
        color={colors.red}
      />
      <PeakTile
        label="MAX LEAN"
        value={recorded ? `${Math.round(Math.max(stats.maxLeanLeftDeg, stats.maxLeanRightDeg))}°` : '—'}
        detail={`L ${Math.round(stats.maxLeanLeftDeg)}° R ${Math.round(stats.maxLeanRightDeg)}°`}
        color={colors.accent}
      />
    </View>
  );
});

const PeakTile: React.FC<{ label: string; value: string; detail: string; color: string }> = ({
  label,
  value,
  detail,
  color,
}) => (
  <View style={styles.peakTile}>
    <Text style={[styles.peakLabel, { color }]} numberOfLines={1}>
      {label}
    </Text>
    <Text style={styles.peakValue} numberOfLines={1}>
      {value}
    </Text>
    <Text style={styles.peakDetail} numberOfLines={1}>
      {detail}
    </Text>
  </View>
);

const RideStatsGrid = React.memo(function RideStatsGrid({
  stats,
  leanDeg,
  coolantC,
  units,
}: {
  stats: RideStats;
  leanDeg: number | null;
  coolantC: number | null;
  units: UnitSystem;
}) {
  const hot = coolantC !== null && coolantC >= COOLANT_WARNING_C;
  const speed = (kmh: number) => formatNumber(convertSpeed(kmh, units));
  return (
    <View style={styles.stats}>
      <View style={styles.statsRow}>
        <StatCell label="DURATION" value={formatDuration(stats.durationMs)} />
        <StatCell
          label="DISTANCE"
          value={formatNumber(convertDistance(stats.distanceKm, units), 2)}
          unit={distanceUnitLabel(units)}
        />
      </View>
      <View style={styles.statsRow}>
        <StatCell
          label="AVG / TOP SPEED"
          value={`${speed(stats.avgSpeedKmh)} / ${speed(stats.topSpeedKmh)}`}
          unit={speedUnitLabel(units)}
        />
        <View style={[styles.statCell, styles.splitCell, hot && styles.statCellHot]}>
          <View style={styles.splitHalf}>
            <Text style={styles.statLabel}>LEAN</Text>
            <Text style={[styles.statValue, styles.splitValue]} numberOfLines={1} adjustsFontSizeToFit>
              {formatLean(leanDeg)}
            </Text>
          </View>
          <View style={styles.splitHalf}>
            <Text style={[styles.statLabel, hot && styles.hotText]} numberOfLines={1}>
              {hot ? 'HOT' : 'COOLANT'}
            </Text>
            <Text
              style={[styles.statValue, styles.splitValue, hot && styles.hotText]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {coolantC === null
                ? '—'
                : `${formatNumber(convertTemp(coolantC, units))}${tempUnitLabel(units)}`}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
});

const StatCell: React.FC<{ label: string; value: string; unit?: string }> = ({
  label,
  value,
  unit,
}) => (
  <View style={styles.statCell}>
    <Text style={styles.statLabel} numberOfLines={1}>
      {label}
    </Text>
    <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
      {value}
      {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  obdPill: { flex: 1.2 },
  gpsPill: { flex: 1 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  peaks: { flex: 1, gap: spacing.sm },
  peakTile: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  peakLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  peakValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  peakDetail: { color: colors.textSecondary, fontSize: 11, fontVariant: ['tabular-nums'] },
  stats: { gap: spacing.sm },
  statsRow: { flexDirection: 'row', gap: spacing.sm },
  statCell: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  statCellHot: { borderColor: colors.red, backgroundColor: colors.redMuted },
  splitCell: { flexDirection: 'row', gap: spacing.sm },
  splitHalf: { flex: 1, minWidth: 0 },
  splitValue: { fontSize: 18 },
  statLabel: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  statValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  statUnit: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  hotText: { color: colors.red },
  actionBar: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
  recordingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 24,
    marginBottom: spacing.sm,
  },
  recordingDot: { width: 10, height: 10, borderRadius: 5 },
  recordingText: { color: colors.text, fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  discard: { marginLeft: 'auto' },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  actionHalf: { flex: 1, paddingHorizontal: spacing.sm },
  actionStop: { flex: 1.25, paddingHorizontal: spacing.sm },
});
