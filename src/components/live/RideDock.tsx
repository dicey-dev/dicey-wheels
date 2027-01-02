import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { FloatHudIcon } from '@/components/icons/DiceyIcons';
import type { RideRecorderState } from '@/telemetry/rideRecorder';
import { colors, DOCK_HEIGHT, radii, RIDE_MARGIN } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import type { IconName } from './shared';

export type PendingAction = 'start' | 'stop' | 'discard';
export type RideView = 'dial' | 'map';

/** Touch reaches this far above the drawn bar. Below it, touch runs to the edge of the screen. */
const REACH_ABOVE = 10;
/** A second tap on Finish only counts while the button still asks for it. */
const CONFIRM_MS = 3000;

export interface RideDockProps {
  ready: boolean;
  view: RideView;
  recorderState: RideRecorderState;
  pending: PendingAction | null;
  /** The last save failed; the ride is still in memory. */
  saveFailed: boolean;
  highlights: number;
  hud: { supported: boolean; visible: boolean };
  /** Space under the bar down to the screen edge. It belongs to the buttons too. */
  bottomInset: number;
  onToggleView: () => void;
  onToggleHud: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onHighlight: () => void;
  onFinish: () => void;
  onKeepRide: () => void;
}

type Tone = 'plain' | 'start' | 'gold' | 'finish' | 'armed' | 'resume' | 'on';

const TONES: Record<Tone, { bg: string; border: string; text: string }> = {
  plain: { bg: colors.fill, border: 'transparent', text: colors.text },
  start: { bg: colors.accent, border: 'transparent', text: colors.primaryText },
  gold: { bg: colors.goldMuted, border: colors.goldBorder, text: colors.goldText },
  finish: { bg: 'rgba(239, 68, 68, 0.06)', border: colors.redBorder, text: colors.redSoft },
  armed: { bg: 'rgba(239, 68, 68, 0.9)', border: colors.red, text: colors.text },
  resume: { bg: '#F1F4F8', border: 'transparent', text: '#0A0D12' },
  on: { bg: colors.accentMuted, border: 'rgba(52, 211, 153, 0.42)', text: colors.accentBright },
};

/** The drawn face is 42 dp tall; the button around it is the full height a glove can hit. */
const Key: React.FC<{
  label: string;
  tone?: Tone;
  flex: number;
  icon?: IconName | ((color: string) => React.ReactNode);
  iconColor?: string;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  checked?: boolean;
  onPress: () => void;
}> = ({ label, tone = 'plain', flex, icon, iconColor, busy, disabled, accessibilityLabel, checked, onPress }) => {
  const { bg, border, text } = TONES[tone];
  const wide = flex > 90;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole={checked === undefined ? 'button' : 'switch'}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || busy, busy, checked }}
      style={[styles.key, { flex }]}
    >
      {({ pressed }) => (
        <View style={[styles.face, { backgroundColor: bg, borderColor: border }, pressed && styles.pressed,
          disabled && styles.disabled]}>
          {busy ? <ActivityIndicator size="small" color={text} />
            : typeof icon === 'function' ? icon(iconColor ?? text)
              : icon ? <Ionicons name={icon} size={wide ? 17 : 16} color={iconColor ?? text} /> : null}
          <Text style={[styles.text, wide && styles.wideText, { color: text }]} numberOfLines={1}
            adjustsFontSizeToFit maxFontSizeMultiplier={1.1}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
};

/** The only place ride controls live, identical over the dial and over the map. */
export const RideDock: React.FC<RideDockProps> = ({
  ready, view, recorderState, pending, saveFailed, highlights, hud, bottomInset,
  onToggleView, onToggleHud, onStart, onPause, onResume, onHighlight, onFinish, onKeepRide,
}) => {
  const [armed, setArmed] = useState(false);
  const locked = pending !== null;
  const paused = recorderState === 'paused';

  useEffect(() => {
    if (!armed) return;
    if (!paused) {
      setArmed(false);
      return;
    }
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed, paused]);

  const flip = (
    <Key key="view" flex={70} label={view === 'dial' ? 'Map' : 'Dial'}
      icon={view === 'dial' ? 'map-outline' : 'speedometer-outline'}
      accessibilityLabel={view === 'dial' ? 'Show map' : 'Show dial'} onPress={onToggleView} />
  );

  let keys: React.ReactNode;
  if (pending === 'stop' || pending === 'discard') {
    keys = <Key flex={296} label={pending === 'stop' ? 'Saving ride…' : 'Discarding…'} busy onPress={onFinish} />;
  } else if (recorderState === 'idle') {
    keys = (
      <>
        {flip}
        <Key flex={140} tone="start" label={ready ? 'Start Ride' : 'Preparing'} icon="play"
          busy={!ready || pending === 'start'} onPress={onStart} />
        <Key flex={70} label="HUD" tone={hud.visible ? 'on' : 'plain'} disabled={!hud.supported}
          icon={(color) => <FloatHudIcon size={17} color={color} />} checked={hud.visible}
          accessibilityLabel="Float HUD over other apps" onPress={onToggleHud} />
      </>
    );
  } else if (recorderState === 'recording') {
    keys = (
      <>
        {flip}
        <Key flex={140} tone="gold" label="Highlight" icon="star" iconColor={colors.goldBright} disabled={locked}
          accessibilityLabel={`Save highlight, ${highlights} so far`} onPress={onHighlight} />
        <Key flex={70} label="Pause" icon="pause" disabled={locked} accessibilityLabel="Pause ride" onPress={onPause} />
      </>
    );
  } else if (saveFailed) {
    keys = (
      <>
        <Key flex={148} tone="finish" label="Retry save" icon="refresh" disabled={locked} onPress={onFinish} />
        <Key flex={148} tone="resume" label="Keep ride" disabled={locked} onPress={onKeepRide} />
      </>
    );
  } else {
    // Resume covers the spot Pause was in, so a double tap on Pause can never end a ride.
    keys = (
      <>
        <Key flex={112} tone={armed ? 'armed' : 'finish'} label={armed ? 'Tap again to end' : 'Finish'}
          icon={armed ? undefined : 'flag-outline'} disabled={locked}
          accessibilityLabel={armed ? 'Tap again to end the ride' : 'Finish ride, needs two taps'}
          onPress={() => {
            setArmed(!armed);
            if (armed) onFinish();
          }} />
        <Key flex={176} tone="resume" label="Resume" icon="play" disabled={locked}
          accessibilityLabel="Resume ride" onPress={onResume} />
      </>
    );
  }

  return (
    <View style={[styles.dock, { height: REACH_ABOVE + DOCK_HEIGHT + bottomInset }]}>
      <View style={styles.bar} pointerEvents="none" />
      <View style={styles.keys}>{keys}</View>
    </View>
  );
};

const FACE_HEIGHT = 42;

const styles = StyleSheet.create({
  dock: { paddingHorizontal: RIDE_MARGIN },
  bar: {
    position: 'absolute', top: REACH_ABOVE, left: RIDE_MARGIN, right: RIDE_MARGIN, height: DOCK_HEIGHT,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.edge, backgroundColor: colors.dock,
  },
  keys: { flex: 1, flexDirection: 'row', paddingHorizontal: 4 },
  key: { paddingHorizontal: 3, paddingTop: REACH_ABOVE + (DOCK_HEIGHT - FACE_HEIGHT) / 2 },
  face: {
    height: FACE_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    paddingHorizontal: 6, borderRadius: 8, borderWidth: 1,
  },
  pressed: { opacity: 0.65, transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.4 },
  text: { fontFamily: fonts.medium, fontSize: 14, flexShrink: 1 },
  wideText: { fontFamily: fonts.semibold, fontSize: 15.5 },
});
