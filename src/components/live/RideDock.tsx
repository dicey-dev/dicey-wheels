import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RideRecorderState } from '@/telemetry/rideRecorder';
import { colors, radii, RIDE_CONTROL_HEIGHT, spacing } from '@/theme/colors';
import { PauseReason } from '@/types';
import { BottomSheet, SheetRow } from './BottomSheet';
import { PulseDot } from './PulseDot';
import { ActionButton, tapHaptic } from './shared';

export type PendingAction = 'start' | 'stop' | 'discard';

export interface BikeNotice {
  kind: 'ready' | 'demo' | 'busy' | 'missing';
  text: string;
}

export interface RideDockProps {
  ready: boolean;
  recorderState: RideRecorderState;
  pauseReason: PauseReason;
  pending: PendingAction | null;
  /** The last save failed; the ride is still in memory. */
  saveFailed: boolean;
  highlights: number;
  bike: BikeNotice;
  /** What this recording lacks, or that it is a demo. */
  recordingNote: string | null;
  onOpenBike: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStayPaused: () => void;
  onHighlight: () => void;
  onFinish: () => void;
  onKeepRide: () => void;
  onDiscard: () => void;
}

const NOTICE_COLORS: Record<BikeNotice['kind'], string> = {
  ready: colors.green,
  demo: colors.purple,
  busy: colors.cyan,
  missing: colors.textMuted,
};

/** Shows "Highlight saved · 3" for a moment each time the recorder stores one. */
function useSavedHighlight(highlights: number): boolean {
  const previous = useRef(highlights);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const added = highlights > previous.current;
    previous.current = highlights;
    if (!added) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 2500);
    return () => clearTimeout(timer);
  }, [highlights]);
  return visible;
}

/** The only place ride controls live. Every state has the same height, so the map never jumps. */
export const RideDock: React.FC<RideDockProps> = ({
  ready,
  recorderState,
  pauseReason,
  pending,
  saveFailed,
  highlights,
  bike,
  recordingNote,
  onOpenBike,
  onStart,
  onPause,
  onResume,
  onStayPaused,
  onHighlight,
  onFinish,
  onKeepRide,
  onDiscard,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const highlightSaved = useSavedHighlight(highlights);
  const locked = pending !== null;
  const recording = recorderState === 'recording';

  const finish = (
    <ActionButton
      label="Finish"
      icon="stop"
      variant="danger"
      size="lg"
      disabled={locked}
      onPress={onFinish}
      style={styles.action}
    />
  );

  let status: React.ReactNode;
  let controls: React.ReactNode;
  if (pending === 'stop') {
    status = <Status color={colors.accent} text="Writing route and telemetry" />;
    controls = <ActionButton label="Saving ride…" variant="primary" size="lg" busy onPress={onFinish} style={styles.action} />;
  } else if (recorderState === 'idle') {
    status = (
      <Pressable
        onPress={onOpenBike}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityHint="Opens the bike connection in Garage"
        style={({ pressed }) => [styles.notice, pressed && styles.dim]}
      >
        {bike.kind === 'busy' ? (
          <ActivityIndicator size={12} color={NOTICE_COLORS.busy} />
        ) : (
          <View style={[styles.dot, { backgroundColor: NOTICE_COLORS[bike.kind] }]} />
        )}
        <Text style={styles.noticeText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
          {bike.text}
        </Text>
        {bike.kind === 'missing' && (
          <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
        )}
      </Pressable>
    );
    controls = (
      <ActionButton
        label={ready ? 'START RIDE' : 'PREPARING'}
        variant="primary"
        size="lg"
        busy={!ready || pending === 'start'}
        onPress={onStart}
        style={styles.action}
      />
    );
  } else if (saveFailed) {
    status = <Status icon="alert-circle" color={colors.red} text="Not saved yet. The ride is kept on this phone." />;
    controls = (
      <>
        <ActionButton label="Retry save" variant="primary" size="lg" disabled={locked} onPress={onFinish} style={styles.action} />
        <ActionButton label="Keep ride" size="lg" disabled={locked} onPress={onKeepRide} style={styles.action} />
      </>
    );
  } else if (recording) {
    status = highlightSaved ? (
      <Status icon="star" color={colors.gold} text={`Highlight saved · ${highlights}`} />
    ) : (
      <Status pulse color={colors.red} text={recordingNote ? `Recording · ${recordingNote}` : 'Recording'} />
    );
    controls = (
      <>
        <ActionButton label="Pause" icon="pause" size="lg" disabled={locked} onPress={onPause} style={styles.action} />
        <Pressable
          onPress={onHighlight}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={`Mark highlight, ${highlights} so far`}
          style={({ pressed }) => [styles.star, pressed && styles.starPressed]}
        >
          <Ionicons name={highlights > 0 ? 'star' : 'star-outline'} size={26} color={colors.gold} />
          {highlights > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText} allowFontScaling={false}>
                {highlights}
              </Text>
            </View>
          )}
        </Pressable>
        {finish}
      </>
    );
  } else if (pauseReason === 'auto') {
    status = <Status icon="pause" color={colors.amber} filled text="Waiting for bike" detail="Resumes when it reconnects" />;
    controls = (
      <>
        <ActionButton label="Stay paused" size="lg" disabled={locked} onPress={onStayPaused} style={styles.action} />
        {finish}
      </>
    );
  } else {
    status = <Status icon="pause" color={colors.amber} filled text={pending === 'discard' ? 'Discarding…' : 'Paused'} />;
    controls = (
      <>
        <ActionButton label="Resume" icon="play" variant="primary" size="lg" disabled={locked} onPress={onResume} style={styles.action} />
        {finish}
        <Pressable
          onPress={() => {
            tapHaptic();
            setMenuOpen(true);
          }}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel="More ride options"
          style={({ pressed }) => [styles.more, (pressed || locked) && styles.dim]}
        >
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
        </Pressable>
      </>
    );
  }

  return (
    <View style={styles.dock}>
      <View style={styles.status}>{status}</View>
      <View style={styles.actions}>{controls}</View>
      <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Paused ride">
        <SheetRow
          label="Discard ride"
          detail="Deletes the route and telemetry recorded so far"
          icon="trash-outline"
          color={colors.red}
          onPress={() => {
            setMenuOpen(false);
            onDiscard();
          }}
        />
      </BottomSheet>
    </View>
  );
};

const Status: React.FC<{
  color: string;
  text: string;
  detail?: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  pulse?: boolean;
  filled?: boolean;
}> = ({ color, text, detail, icon, pulse = false, filled = false }) => (
  <View style={styles.notice} accessible accessibilityLiveRegion="polite">
    <View style={[styles.notice, filled && styles.filled]}>
      {pulse ? <PulseDot color={color} size={8} /> : icon ? <Ionicons name={icon} size={13} color={color} /> : null}
      <Text
        style={[styles.statusText, filled && { color }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.15}
      >
        {text}
      </Text>
    </View>
    {detail ? (
      <Text style={styles.noticeText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {detail}
      </Text>
    ) : null}
  </View>
);

const styles = StyleSheet.create({
  dock: { padding: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.md, gap: spacing.md },
  status: { height: 26, justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 26, flexShrink: 1 },
  noticeText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500', flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: colors.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  filled: { paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.amberMuted },
  actions: { flexDirection: 'row', gap: spacing.sm, height: RIDE_CONTROL_HEIGHT },
  action: { flex: 1, paddingHorizontal: spacing.md },
  dim: { opacity: 0.5 },
  star: {
    width: RIDE_CONTROL_HEIGHT + 8,
    height: RIDE_CONTROL_HEIGHT,
    borderRadius: radii.xl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  starPressed: { backgroundColor: colors.amberMuted },
  more: {
    width: 52,
    height: RIDE_CONTROL_HEIGHT,
    borderRadius: radii.xl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  badge: {
    position: 'absolute',
    top: 8,
    right: 10,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.gold,
  },
  badgeText: { color: colors.primaryText, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
