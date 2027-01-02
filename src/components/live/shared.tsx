import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ObdPlugIcon } from '@/components/icons/DiceyIcons';
import { AppContextValue } from '@/state/AppContext';
import { OBD_FRESH_MS } from '@/telemetry/sensorFusion';
import { colors, DOCK_HEIGHT, radii, spacing } from '@/theme/colors';
import { body, fonts, heading } from '@/theme/typography';
import {
  AppSettings,
  ObdConnectionState,
  ObdSnapshot,
  TelemetrySample,
} from '@/types';

export { BATTERY_WARNING_V, COOLANT_DANGER_C, COOLANT_WARNING_C } from './rideAlerts';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const text = value.toFixed(digits);
  // toFixed keeps the sign of tiny negatives ("-0"), which reads as a glitch on a gauge.
  return Number(text) === 0 ? text.replace('-', '') : text;
}

export function formatSigned(value: number | null | undefined, digits = 1): string {
  const text = formatNumber(value, digits);
  return text !== '—' && Number(text) > 0 ? `+${text}` : text;
}

export function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, '');
}

/** RPM at which the gauges call for a shift, or null when the rider turned the shift light off. */
export function shiftLightRpm(settings: AppSettings): number | null {
  return settings.shiftLightEnabled ? settings.bikeProfile.shiftLightRpm : null;
}

/** A fast ECU reading, or null once the bike is gone or that PID stopped answering. */
function freshReading(snapshot: ObdSnapshot, value: number | null, pid: string): number | null {
  if (!snapshot.connected || value === null) return null;
  const readAt = snapshot.rawReadings[pid]?.timestamp ?? snapshot.timestamp;
  return Date.now() - readAt <= OBD_FRESH_MS ? value : null;
}

/** Speed straight from PID 010D. GPS never stands in for it. */
export function liveSpeedKmh(snapshot: ObdSnapshot): number | null {
  return freshReading(snapshot, snapshot.speedKmh, '010D');
}

/** Engine speed straight from PID 010C. */
export function liveRpm(snapshot: ObdSnapshot): number | null {
  return freshReading(snapshot, snapshot.rpm, '010C');
}

/** Acceleration derived from successive OBD speeds; unknown whenever OBD speed is. */
export function liveAccelMs2(snapshot: ObdSnapshot, sample: TelemetrySample | null): number | null {
  if (!sample || sample.obdSpeedKmh === null || liveSpeedKmh(snapshot) === null) return null;
  return sample.accelMs2;
}

// ---------------------------------------------------------------------------
// Haptics
// ---------------------------------------------------------------------------

export function tapHaptic(
  style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Light
): void {
  Haptics.impactAsync(style).catch(() => {});
}

export function resultHaptic(success: boolean): void {
  Haptics.notificationAsync(
    success ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error
  ).catch(() => {});
}

// ---------------------------------------------------------------------------
// Connection helpers
// ---------------------------------------------------------------------------

export function isObdBusy(state: ObdConnectionState): boolean {
  return state === 'connecting' || state === 'initializing' || state === 'scanning';
}

/** One-tap simulator launch with a busy flag and a readable failure message. */
export function useSimulatorLauncher(connectSimulator: AppContextValue['connectSimulator']) {
  const [launching, setLaunching] = useState(false);
  const busyRef = useRef(false);

  const launch = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLaunching(true);
    tapHaptic();
    try {
      await connectSimulator();
    } catch (error) {
      Alert.alert('Simulator did not start', errorText(error));
    } finally {
      busyRef.current = false;
      setLaunching(false);
    }
  }, [connectSimulator]);

  return { launching, launch };
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

const BUTTON_COLORS: Record<ButtonVariant, { bg: string; fg: string }> = {
  primary: { bg: colors.accent, fg: colors.primaryText },
  secondary: { bg: colors.surfaceElevated, fg: colors.text },
  danger: { bg: colors.redMuted, fg: colors.red },
  ghost: { bg: 'transparent', fg: colors.textSecondary },
};

export const ActionButton: React.FC<{
  label: string;
  onPress: () => void;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: 'lg' | 'md';
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({
  label,
  onPress,
  icon,
  variant = 'secondary',
  size = 'md',
  busy = false,
  disabled = false,
  style,
}) => {
  const palette = BUTTON_COLORS[variant];
  const blocked = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy }}
      style={({ pressed }) => [
        styles.button,
        size === 'lg' && styles.buttonLg,
        { backgroundColor: palette.bg },
        blocked && styles.blocked,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : icon ? (
        <Ionicons name={icon} size={size === 'lg' ? 20 : 17} color={palette.fg} />
      ) : null}
      <Text
        style={[styles.buttonText, size === 'lg' && styles.buttonTextLg, { color: palette.fg }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {label}
      </Text>
    </Pressable>
  );
};

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.segments, style]} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (selected) return;
              tapHaptic();
              onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text
              style={[styles.segmentText, selected && styles.segmentTextSelected]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The one thing the rider can do next while there is no bike. */
function waitingHint(autoConnectStatus: string | null, rememberedName: string | null): string {
  const adapter = rememberedName ?? 'your adapter';
  if (autoConnectStatus === null) {
    return 'Turn the ignition on, then connect your OBD-II adapter in Garage.';
  }
  if (/permission/i.test(autoConnectStatus)) return `Allow Bluetooth in Garage so ${adapter} can reconnect.`;
  if (/for bluetooth/i.test(autoConnectStatus)) return `Turn on Bluetooth so ${adapter} can reconnect.`;
  return `Turn the ignition on and ${adapter} connects by itself.`;
}

/** Shown wherever live data needs a connection first. */
export const WaitingForBike = React.memo(function WaitingForBike({
  state,
  autoConnectStatus,
  rememberedName,
  onConnect,
}: {
  state: ObdConnectionState;
  /** Set while auto-connect is looking for the remembered adapter. */
  autoConnectStatus: string | null;
  rememberedName: string | null;
  onConnect: () => void;
}) {
  const busy = isObdBusy(state);
  return (
    <View style={styles.waiting}>
      <View style={styles.waitingTop}>
        <View style={styles.waitingIcon}>
          {busy ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <ObdPlugIcon size={24} color={colors.textSecondary} />
          )}
        </View>
        <View style={styles.waitingText} accessible accessibilityLiveRegion="polite">
          <Text style={styles.sectionTitle}>{busy ? 'Connecting to bike…' : 'Waiting for bike'}</Text>
          <Text style={styles.waitingBody}>
            {busy
              ? 'Reading the ECU parameter list. This can take a few seconds.'
              : waitingHint(autoConnectStatus, rememberedName)}
          </Text>
        </View>
      </View>
      {!busy && <ActionButton label="Connect adapter" onPress={onConnect} />}
    </View>
  );
});

/** Card that folds secondary detail away behind its title. */
export const Collapsible: React.FC<{
  title: string;
  /** Short state shown beside the title, readable without opening the card. */
  summary?: string;
  summaryColor?: string;
  defaultOpen?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}> = ({ title, summary, summaryColor, defaultOpen = false, contentStyle, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={styles.collapsible}>
      <Pressable
        onPress={() => {
          tapHaptic();
          setOpen((current) => !current);
        }}
        accessibilityRole="button"
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.collapsibleHeader, pressed && styles.pressed]}
      >
        <Text style={styles.collapsibleTitle}>{title}</Text>
        {summary ? (
          <Text
            style={[styles.collapsibleSummary, summaryColor ? { color: summaryColor } : null]}
            numberOfLines={1}
          >
            {summary}
          </Text>
        ) : null}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
      </Pressable>
      {/* Children mount only while open, so folded live readouts cost nothing. */}
      {open && <View style={[styles.collapsibleBody, contentStyle]}>{children}</View>}
    </View>
  );
};

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  blocked: { opacity: 0.4 },
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: 10,
  },
  buttonLg: { minHeight: DOCK_HEIGHT, borderRadius: radii.md },
  buttonText: { fontSize: 14, fontFamily: fonts.semibold, flexShrink: 1 },
  buttonTextLg: { fontSize: 16, fontFamily: fonts.semibold, letterSpacing: 0.3 },
  segments: {
    flexDirection: 'row',
    backgroundColor: '#0A0C0F',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
  },
  segment: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    paddingHorizontal: spacing.xs,
  },
  segmentSelected: { backgroundColor: colors.surfaceHighlight },
  segmentText: { color: colors.textSecondary, fontSize: 13, fontFamily: fonts.medium },
  segmentTextSelected: { color: colors.text, fontFamily: fonts.semibold },
  sectionTitle: heading,
  waiting: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  waitingTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  waitingIcon: {
    width: 48,
    height: 48,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  waitingText: { flex: 1 },
  waitingBody: { ...body, marginTop: 2 },
  collapsible: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
  },
  collapsibleHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  collapsibleTitle: { ...heading, fontSize: 16, flex: 1 },
  collapsibleSummary: { color: colors.textSecondary, fontSize: 13, fontFamily: fonts.regular, fontVariant: ['tabular-nums'], flexShrink: 1 },
  collapsibleBody: { paddingBottom: spacing.lg },
});
