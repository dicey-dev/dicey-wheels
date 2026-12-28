import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { getMetricLegend } from './heatmapUtils';
import {
  convertDistance,
  convertSpeed,
  distanceUnitLabel,
  formatDuration,
  speedUnitLabel,
} from '@/config/bikeProfile';

export interface FullScreenMapModalProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  samples: TelemetrySample[];
  metric: HeatmapMetric;
  onChangeMetric?: (metric: HeatmapMetric) => void;
  availableMetrics?: HeatmapMetric[];
  units: UnitSystem;
  mapStyle: MapStyleId;
  onChangeMapStyle?: (style: MapStyleId) => void;
  followLatest?: boolean;
  activeSampleIndex?: number | null;
  onSelectSampleIndex?: (index: number) => void;
  topSpeedEvent?: PeakEvent | null;
  maxAccelEvent?: PeakEvent | null;
  maxDecelEvent?: PeakEvent | null;
  maxHrEvent?: PeakEvent | null;
  /** Optional live ride HUD values + quick actions when opened during a ride */
  liveHud?: {
    speedKmh: number | null;
    rpm: number | null;
    heartRateBpm?: number | null;
    distanceKm: number;
    durationMs: number;
    recording: boolean;
    autoPaused?: boolean;
    manualPaused?: boolean;
    highlightCount?: number;
    onPauseResume?: () => void;
    onMarkHighlight?: () => void;
  };
}

const ALL_METRICS: ReadonlyArray<{ id: HeatmapMetric; label: string; group: 'bike' | 'watch' }> = [
  { id: 'speed', label: 'Bike Speed', group: 'bike' },
  { id: 'rpm', label: 'RPM', group: 'bike' },
  { id: 'accel', label: 'Accel / Brake', group: 'bike' },
  { id: 'throttle', label: 'Throttle', group: 'bike' },
  { id: 'coolant', label: 'Coolant', group: 'bike' },
  { id: 'hr', label: '♥ Heart Rate', group: 'watch' },
  { id: 'hrv', label: 'HRV (RR)', group: 'watch' },
];

export const FullScreenMapModal: React.FC<FullScreenMapModalProps> = ({
  visible,
  onClose,
  title = 'Route Map',
  samples,
  metric,
  onChangeMetric,
  availableMetrics,
  units,
  mapStyle,
  onChangeMapStyle,
  followLatest = false,
  activeSampleIndex = null,
  onSelectSampleIndex,
  topSpeedEvent = null,
  maxAccelEvent = null,
  maxDecelEvent = null,
  maxHrEvent = null,
  liveHud,
}) => {
  const [metricMenuOpen, setMetricMenuOpen] = useState(false);

  const legend = useMemo(() => getMetricLegend(metric, units), [metric, units]);
  const metricOptions = useMemo(() => {
    if (!availableMetrics) return ALL_METRICS;
    const allowed = new Set(availableMetrics);
    return ALL_METRICS.filter((m) => allowed.has(m.id));
  }, [availableMetrics]);

  const inspected =
    activeSampleIndex !== null && samples[activeSampleIndex]
      ? samples[activeSampleIndex]
      : null;

  const currentMetricLabel =
    ALL_METRICS.find((m) => m.id === metric)?.label ?? legend.label;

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
          maxHrEvent={maxHrEvent}
          height="100%"
          borderless
          showLegend={false}
          showStylePicker
          topControlsOffset={46}
        />

        {/* Top-left back button only (uncluttered) */}
        <SafeAreaView style={styles.topOverlay} edges={['top']} pointerEvents="box-none">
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
        </SafeAreaView>

        {/* Bottom overlay: compact lower-left metric picker + legend + live/inspected HUD */}
        <SafeAreaView style={styles.bottomOverlay} edges={['bottom']} pointerEvents="box-none">
          {metricMenuOpen && onChangeMetric && (
            <View style={styles.metricPopover}>
              {metricOptions.map((opt) => {
                const active = opt.id === metric;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => {
                      onChangeMetric(opt.id);
                      setMetricMenuOpen(false);
                    }}
                    style={[styles.metricOption, active && styles.metricOptionActive]}
                  >
                    <Text
                      style={[
                        styles.metricOptionText,
                        opt.group === 'watch' && { color: colors.hr },
                        active && styles.metricOptionTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          <View style={styles.lowerLeftRow} pointerEvents="box-none">
            {onChangeMetric ? (
              <Pressable
                onPress={() => setMetricMenuOpen((v) => !v)}
                style={({ pressed }) => [styles.metricTrigger, pressed && styles.pressed]}
              >
                <Text style={styles.metricTriggerText}>{currentMetricLabel}</Text>
                <Ionicons
                  name={metricMenuOpen ? 'chevron-up' : 'chevron-down'}
                  size={14}
                  color={colors.accent}
                />
                <View style={styles.miniStops}>
                  {legend.stops.map((s, idx) => (
                    <View
                      key={idx}
                      style={[styles.miniStopDot, { backgroundColor: s.color }]}
                    />
                  ))}
                </View>
              </Pressable>
            ) : null}
          </View>

          {liveHud ? (
            <View style={styles.hudCard}>
              <View style={styles.hudPrimary}>
                <Text style={styles.hudSpeed}>
                  {liveHud.speedKmh !== null
                    ? Math.round(convertSpeed(liveHud.speedKmh, units))
                    : '—'}
                </Text>
                <Text style={styles.hudUnit}>{speedUnitLabel(units).toUpperCase()}</Text>
              </View>
              <View style={styles.hudDivider} />
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>RPM</Text>
                <Text style={styles.hudVal}>
                  {liveHud.rpm !== null ? Math.round(liveHud.rpm).toLocaleString() : '—'}
                </Text>
              </View>
              {liveHud.heartRateBpm != null ? (
                <View style={styles.hudStat}>
                  <Text style={[styles.hudLabel, { color: colors.hr }]}>♥ HR</Text>
                  <Text style={[styles.hudVal, { color: colors.hr }]}>
                    {Math.round(liveHud.heartRateBpm)}
                  </Text>
                </View>
              ) : (
                <View style={styles.hudStat}>
                  <Text style={styles.hudLabel}>DIST</Text>
                  <Text style={styles.hudVal}>
                    {convertDistance(liveHud.distanceKm, units).toFixed(1)}{' '}
                    {distanceUnitLabel(units)}
                  </Text>
                </View>
              )}
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>
                  {liveHud.autoPaused
                    ? 'WAITING'
                    : liveHud.manualPaused
                      ? 'PAUSED'
                      : liveHud.recording
                        ? 'REC'
                        : 'TIME'}
                </Text>
                <Text
                  style={[
                    styles.hudVal,
                    liveHud.autoPaused || liveHud.manualPaused
                      ? { color: colors.amber }
                      : liveHud.recording
                        ? { color: colors.accent }
                        : undefined,
                  ]}
                >
                  {formatDuration(liveHud.durationMs)}
                </Text>
              </View>
              {liveHud.recording && liveHud.onMarkHighlight && (
                <Pressable
                  onPress={liveHud.onMarkHighlight}
                  style={({ pressed }) => [styles.hudStarBtn, pressed && styles.pressed]}
                  accessibilityLabel="Mark highlight"
                >
                  <Ionicons name="star" size={16} color={colors.gold} />
                  {(liveHud.highlightCount ?? 0) > 0 && (
                    <Text style={styles.hudStarCount}>{liveHud.highlightCount}</Text>
                  )}
                </Pressable>
              )}
            </View>
          ) : inspected ? (
            <View style={styles.hudCard}>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>SPEED</Text>
                <Text style={styles.hudVal}>
                  {inspected.obdSpeedKmh !== null
                    ? `${Math.round(convertSpeed(inspected.obdSpeedKmh, units))} ${speedUnitLabel(units)}`
                    : '—'}
                </Text>
              </View>
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>RPM</Text>
                <Text style={styles.hudVal}>
                  {inspected.rpm !== null ? Math.round(inspected.rpm).toLocaleString() : '—'}
                </Text>
              </View>
              {inspected.heartRateBpm != null && (
                <View style={styles.hudStat}>
                  <Text style={[styles.hudLabel, { color: colors.hr }]}>♥ HR</Text>
                  <Text style={[styles.hudVal, { color: colors.hr }]}>
                    {Math.round(inspected.heartRateBpm)}
                  </Text>
                </View>
              )}
              <View style={styles.hudStat}>
                <Text style={styles.hudLabel}>ACCEL</Text>
                <Text style={styles.hudVal}>
                  {inspected.obdSpeedKmh !== null
                    ? `${inspected.accelMs2 >= 0 ? '+' : ''}${inspected.accelMs2.toFixed(1)}`
                    : '—'}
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
    right: 68,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    flexDirection: 'row',
  },
  closeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.scrim,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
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
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  lowerLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.scrim,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  metricTriggerText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  miniStops: {
    flexDirection: 'row',
    gap: 3,
    alignItems: 'center',
  },
  miniStopDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  metricPopover: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: 4,
    gap: 2,
    minWidth: 168,
  },
  metricOption: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radii.sm,
  },
  metricOptionActive: {
    backgroundColor: colors.accentMuted,
  },
  metricOptionText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  metricOptionTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  hudCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.scrim,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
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
  hudStarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  hudStarCount: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
    fontFamily: fontMono,
  },
});
