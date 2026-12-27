import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RideRecorderState } from '@/telemetry/rideRecorder';
import { colors, radii, spacing } from '@/theme/colors';
import { PauseReason } from '@/types';
import { PulseDot } from './PulseDot';
import { ActionButton } from './shared';

export type PendingAction = 'start' | 'stop' | 'discard';

/** The only place ride controls live. The status line keeps its height so the map never jumps. */
export const RideDock: React.FC<{
  ready: boolean;
  recorderState: RideRecorderState;
  pauseReason: PauseReason;
  pending: PendingAction | null;
  highlights: number;
  /** Null hides the virtual-bike link. */
  onSimulate: (() => void) | null;
  simulating: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onHighlight: () => void;
  onStop: () => void;
  onDiscard: () => void;
}> = ({
  ready,
  recorderState,
  pauseReason,
  pending,
  highlights,
  onSimulate,
  simulating,
  onStart,
  onPause,
  onResume,
  onHighlight,
  onStop,
  onDiscard,
}) => {
  if (recorderState === 'idle') {
    return (
      <View style={styles.dock}>
        <ActionButton
          label={ready ? 'START RIDE' : 'PREPARING'}
          variant="primary"
          size="lg"
          busy={!ready || pending === 'start'}
          onPress={onStart}
        />
        {onSimulate && (
          <Pressable
            onPress={onSimulate}
            disabled={simulating}
            accessibilityRole="button"
            hitSlop={{ left: 24, right: 24 }}
            style={({ pressed }) => [styles.link, (pressed || simulating) && styles.dim]}
          >
            <Text style={styles.linkText}>
              {simulating ? 'Starting virtual bike…' : 'Try Virtual Scrambler'}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }

  const recording = recorderState === 'recording';
  const auto = pauseReason === 'auto';
  const locked = pending !== null;
  return (
    <View style={styles.dock}>
      <View style={styles.status}>
        <View
          style={[styles.pill, !recording && styles.pillPaused]}
          accessible
          accessibilityLiveRegion="polite"
        >
          {recording ? (
            <PulseDot color={colors.red} size={8} />
          ) : (
            <Ionicons name="pause" size={12} color={colors.amber} />
          )}
          <Text
            style={[styles.pillText, !recording && styles.pillTextPaused]}
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.1}
          >
            {recording ? 'RECORDING' : auto ? 'AUTO-PAUSED · Resumes when moving' : 'PAUSED'}
          </Text>
        </View>
        {!recording && (
          <Pressable
            onPress={onDiscard}
            disabled={locked}
            accessibilityRole="button"
            accessibilityLabel="Discard ride"
            hitSlop={12}
            style={({ pressed }) => (pressed || locked) && styles.dim}
          >
            <Text style={styles.discard}>{pending === 'discard' ? 'Discarding…' : 'Discard'}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.actions}>
        <ActionButton
          label={recording ? 'PAUSE' : 'RESUME'}
          icon={recording ? 'pause' : 'play'}
          variant={recording ? 'secondary' : 'primary'}
          size="lg"
          disabled={locked}
          onPress={recording ? onPause : onResume}
          style={styles.pause}
        />
        <Pressable
          onPress={onHighlight}
          disabled={!recording || locked}
          accessibilityRole="button"
          accessibilityLabel={`Mark highlight, ${highlights} so far`}
          accessibilityState={{ disabled: !recording || locked }}
          style={({ pressed }) => [
            styles.star,
            pressed && styles.starPressed,
            !recording && styles.dim,
          ]}
        >
          <Ionicons
            name={highlights > 0 ? 'star' : 'star-outline'}
            size={24}
            color={colors.gold}
          />
          {highlights > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText} allowFontScaling={false}>
                {highlights}
              </Text>
            </View>
          )}
        </Pressable>
        <ActionButton
          label="STOP & SAVE"
          variant="danger"
          size="lg"
          busy={pending === 'stop'}
          disabled={locked}
          onPress={onStop}
          style={styles.stop}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  dock: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.md },
  link: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  dim: { opacity: 0.4 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    height: 28,
    marginBottom: spacing.md,
  },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, height: 28 },
  pillPaused: {
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.amberMuted,
  },
  pillText: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  pillTextPaused: { color: colors.amber, letterSpacing: 0 },
  discard: { color: colors.red, fontSize: 13, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: spacing.sm },
  pause: { flex: 1, paddingHorizontal: spacing.sm },
  stop: { flex: 1.15, paddingHorizontal: spacing.sm },
  star: {
    width: 56,
    height: 60,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.fill,
  },
  starPressed: { backgroundColor: colors.amberMuted },
  badge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.gold,
  },
  badgeText: { color: colors.textInverse, fontSize: 11, fontWeight: '800' },
});
