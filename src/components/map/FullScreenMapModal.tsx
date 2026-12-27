import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  HeatmapMetric,
  MapStyleId,
  PeakEvent,
  TelemetrySample,
  UnitSystem,
} from '@/types';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { RideMapOverlay } from './RideMapOverlay';
import {
  convertDistance,
  convertSpeed,
  distanceUnitLabel,
  formatDuration,
  formatGear,
  speedUnitLabel,
} from '@/config/bikeProfile';

export interface FullScreenMapModalProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  samples: TelemetrySample[];
  metric: HeatmapMetric;
  onChangeMetric?: (metric: HeatmapMetric) => void;
  units: UnitSystem;
  mapStyle: MapStyleId;
  onChangeMapStyle?: (style: MapStyleId) => void;
  followLatest?: boolean;
  activeSampleIndex?: number | null;
  onSelectSampleIndex?: (index: number) => void;
  topSpeedEvent?: PeakEvent | null;
  maxAccelEvent?: PeakEvent | null;
  maxDecelEvent?: PeakEvent | null;
  /** Optional live ride HUD overlay values when opened during a ride */
  liveHud?: {
    speedKmh: number;
    rpm: number | null;
    gear: number | null;
    distanceKm: number;
    durationMs: number;
    recording: boolean;
    autoPaused?: boolean;
  };
}

const METRICS: ReadonlyArray<{ id: HeatmapMetric; label: string }> = [
  { id: 'speed', label: 'Speed' },
  { id: 'rpm', label: 'RPM' },
  { id: 'accel', label: 'Accel / Brake' },
  { id: 'throttle', label: 'Throttle' },
  { id: 'lean', label: 'Lean' },
  { id: 'coolant', label: 'Coolant' },
];

export const FullScreenMapModal: React.FC<FullScreenMapModalProps> = ({
  visible,
  onClose,
  title = 'Full-Screen Map',
  samples,
  metric,
  onChangeMetric,
  units,
  mapStyle,
  onChangeMapStyle,
  followLatest = false,
  activeSampleIndex = null,
  onSelectSampleIndex,
  topSpeedEvent = null,
  maxAccelEvent = null,
  maxDecelEvent = null,
  liveHud,
}) => {
  const inspected =
    activeSampleIndex !== null && samples[activeSampleIndex]
      ? samples[activeSampleIndex]
      : null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <RideMapOverlay
          samples={samples}
          metric={metric}
          units={units}
          mapStyle={mapStyle}
          onChangeMapStyle={onChangeMapStyle}
          followLatest={followLatest}
          activeSampleIndex={activeSampleIndex}
          onSelectSampleIndex={onSelectSampleIndex}
          topSpeedEvent={topSpeedEvent}
          maxAccelEvent={maxAccelEvent}
          maxDecelEvent={maxDecelEvent}
          height="100%"
          borderless
          showLegend={false}
          showStylePicker
          topControlsOffset={46}
        />

        {/* Floating top bar */}
        <SafeAreaView style={styles.topOverlay} edges={['top']} pointerEvents="box-none">
          <View style={styles.topRow} pointerEvents="box-none">
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              accessibilityLabel="Close full-screen map"
            >
              <Ionicons name="chevron-back" size={20} color={colors.text} />
              <Text style={styles.closeText} numberOfLines={1}>
                {title}
              </Text>
            </Pressable>
          </View>

          {onChangeMetric && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.metricRow}
            >
              {METRICS.map((m) => {
                const active = metric === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => onChangeMetric(m.id)}
                    style={[styles.metricChip, active && styles.metricChipActive]}
                  >
                    <Text
                      style={[
                        styles.metricChipText,
                        active && styles.metricChipTextActive,
                      ]}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </SafeAreaView>

        {/* Bottom floating telemetry HUD (live riding OR inspected point) */}
        <SafeAreaView style={styles.bottomOverlay} edges={['bottom']} pointerEvents="box-none">
          {liveHud ? (
            <View style={styles.hudCard}>
              <View style={styles.hudPrimary}>
                <Text style={styles.hudSpeed}>
                  {Math.round(convertSpeed(liveHud.speedKmh, units))}
                </Text>
                <Text style={styles.hudUnit}>{speedUnitLabel(units).toUpperCase()}</Text>
              </View>
              <View style={styles.hudDivider} />
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>GEAR</Text>
                <Text style={styles.hudGear}>{formatGear(liveHud.gear)}</Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>RPM</Text>
                <Text style={styles.hudVal}>
                  {liveHud.rpm !== null ? Math.round(liveHud.rpm).toLocaleString() : '—'}
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>DIST</Text>
                <Text style={styles.hudVal}>
                  {convertDistance(liveHud.distanceKm, units).toFixed(1)}{' '}
                  {distanceUnitLabel(units)}
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>
                  {liveHud.autoPaused ? 'AUTO-PAUSED' : liveHud.recording ? 'REC' : 'TIME'}
                </Text>
                <Text
                  style={[
                    styles.hudVal,
                    liveHud.autoPaused
                      ? { color: colors.amber }
                      : liveHud.recording
                        ? { color: colors.red }
                        : undefined,
                  ]}
                >
                  {formatDuration(liveHud.durationMs)}
                </Text>
              </View>
            </View>
          ) : inspected ? (
            <View style={styles.hudCard}>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>SPEED</Text>
                <Text style={styles.hudVal}>
                  {Math.round(convertSpeed(inspected.speedKmh, units))}{' '}
                  {speedUnitLabel(units)}
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>RPM</Text>
                <Text style={styles.hudVal}>
                  {inspected.rpm !== null ? Math.round(inspected.rpm).toLocaleString() : '—'}
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>GEAR</Text>
                <Text style={styles.hudGear}>{formatGear(inspected.gear)}</Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>ACCEL</Text>
                <Text style={styles.hudVal}>
                  {inspected.accelMs2 >= 0 ? '+' : ''}
                  {inspected.accelMs2.toFixed(1)} m/s²
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>TIME</Text>
                <Text style={styles.hudVal}>{formatDuration(inspected.elapsedMs)}</Text>
              </View>
            </View>
          ) : null}
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 60,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  closeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(14, 18, 24, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    maxWidth: '90%',
  },
  closeText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
  },
  metricRow: {
    gap: 6,
    paddingRight: 20,
  },
  metricChip: {
    backgroundColor: 'rgba(14, 18, 24, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  metricChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  metricChipText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  metricChipTextActive: {
    color: colors.textInverse,
  },
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  hudCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(14, 18, 24, 0.92)',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    marginRight: 52,
  },
  hudPrimary: {
    alignItems: 'center',
  },
  hudSpeed: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    lineHeight: 32,
  },
  hudUnit: {
    color: colors.textSecondary,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  hudDivider: {
    width: 1,
    height: 30,
    backgroundColor: colors.border,
  },
  hudStat: {
    alignItems: 'center',
    gap: 2,
  },
  hudLabel: {
    color: colors.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  hudVal: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  hudGear: {
    color: colors.accentBright,
    fontSize: 16,
    fontWeight: '900',
    fontFamily: fontMono,
  },
});
