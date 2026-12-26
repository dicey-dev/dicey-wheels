import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { AppContextValue, GpsLockStatus } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { AppSettings, BluetoothDeviceInfo, ObdConnectionState } from '@/types';

export const COOLANT_WARNING_C = 104;
export const BATTERY_WARNING_V = 12.2;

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

/** Negative is left, positive is right. */
export function formatLean(deg: number | null | undefined): string {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return '—';
  const rounded = Math.round(deg);
  if (rounded === 0) return '0°';
  return `${rounded < 0 ? 'L' : 'R'} ${Math.abs(rounded)}°`;
}

export function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, '');
}

/**
 * The tachometer lights SHIFT and paints its red zone from one threshold, so turning the
 * shift light off means moving that threshold to the end of the dial.
 */
export function tachShiftRpm(settings: AppSettings): number {
  const { redlineRpm, shiftLightRpm } = settings.bikeProfile;
  return settings.shiftLightEnabled ? shiftLightRpm : Math.max(redlineRpm + 500, 10000);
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
// Status pills
// ---------------------------------------------------------------------------

interface PillTone {
  color: string;
  title: string;
  detail: string;
  busy?: boolean;
}

function describeObd(
  state: ObdConnectionState,
  device: BluetoothDeviceInfo | null,
  batteryVoltage: number | null
): PillTone {
  switch (state) {
    case 'connected': {
      const volts = batteryVoltage !== null ? `${batteryVoltage.toFixed(1)} V` : null;
      if (device?.transport === 'simulator') {
        return {
          color: colors.cyan,
          title: 'SIMULATOR',
          detail: volts ? `Demo mode · ${volts}` : 'Demo mode',
        };
      }
      const name = device?.name || 'OBD adapter';
      return {
        color: colors.green,
        title: 'CONNECTED',
        detail: volts ? `${volts} · ${name}` : name,
      };
    }
    case 'scanning':
      return { color: colors.amber, title: 'SCANNING', detail: 'Finding adapters', busy: true };
    case 'connecting':
      return {
        color: colors.amber,
        title: 'CONNECTING',
        detail: device?.name || 'OBD adapter',
        busy: true,
      };
    case 'initializing':
      return { color: colors.amber, title: 'INITIALIZING', detail: 'Talking to ECU', busy: true };
    case 'error':
      return { color: colors.red, title: 'OBD LINK LOST', detail: 'Tap to reconnect' };
    case 'disconnected':
      return { color: colors.textMuted, title: 'CONNECT OBD', detail: 'Tap to pair adapter' };
  }
}

function describeGps(status: GpsLockStatus, accuracyM: number | null): PillTone {
  switch (status) {
    case 'locked':
      return {
        color: colors.green,
        title: 'GPS LOCKED',
        detail: accuracyM !== null ? `±${Math.round(accuracyM)} m` : 'Position fixed',
      };
    case 'simulated':
      return { color: colors.cyan, title: 'GPS SIM', detail: 'Demo route' };
    case 'searching':
      return { color: colors.amber, title: 'GPS SEARCH', detail: 'Acquiring', busy: true };
    case 'denied':
      return { color: colors.red, title: 'GPS DENIED', detail: 'Tap to enable' };
    case 'idle':
      return { color: colors.textMuted, title: 'GPS OFF', detail: 'Tap to enable' };
  }
}

const StatusPill: React.FC<
  PillTone & {
    icon: IconName;
    onPress?: () => void;
    accessibilityHint?: string;
    style?: StyleProp<ViewStyle>;
  }
> = ({ color, title, detail, busy, icon, onPress, accessibilityHint, style }) => (
  <Pressable
    onPress={onPress}
    disabled={!onPress}
    accessibilityRole={onPress ? 'button' : 'text'}
    accessibilityLabel={`${title}, ${detail}`}
    accessibilityHint={onPress ? accessibilityHint : undefined}
    style={({ pressed }) => [styles.pill, pressed && styles.pressed, style]}
  >
    <Ionicons name={icon} size={18} color={color} />
    <View style={styles.pillText}>
      <Text style={styles.pillTitle} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.pillDetail} numberOfLines={1}>
        {detail}
      </Text>
    </View>
    {busy ? (
      <ActivityIndicator size="small" color={color} />
    ) : (
      <View style={[styles.dot, { backgroundColor: color }]} />
    )}
  </Pressable>
);

export const ObdStatusPill = React.memo(function ObdStatusPill({
  state,
  device,
  batteryVoltage,
  onPress,
  style,
}: {
  state: ObdConnectionState;
  device: BluetoothDeviceInfo | null;
  batteryVoltage: number | null;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <StatusPill
      {...describeObd(state, device, batteryVoltage)}
      icon="bluetooth"
      onPress={onPress}
      accessibilityHint="Opens the garage to manage the adapter"
      style={style}
    />
  );
});

export const GpsStatusPill = React.memo(function GpsStatusPill({
  status,
  accuracyM,
  requestLocationPermission,
  style,
}: {
  status: GpsLockStatus;
  accuracyM: number | null;
  requestLocationPermission: () => Promise<boolean>;
  style?: StyleProp<ViewStyle>;
}) {
  const enable = async () => {
    tapHaptic();
    if (await requestLocationPermission()) return;
    Alert.alert(
      'GPS is not available',
      'Allow precise location for Dicey Wheels and make sure location is switched on.',
      [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open settings', onPress: () => void Linking.openSettings().catch(() => {}) },
      ]
    );
  };
  const live = status === 'locked' || status === 'simulated';
  return (
    <StatusPill
      {...describeGps(status, accuracyM)}
      icon="navigate"
      onPress={live ? undefined : enable}
      accessibilityHint="Requests location access"
      style={style}
    />
  );
});

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'cyan' | 'ghost';

const BUTTON_COLORS: Record<ButtonVariant, { bg: string; border: string; fg: string }> = {
  primary: { bg: colors.accent, border: colors.accentBright, fg: colors.textInverse },
  secondary: { bg: colors.surfaceHighlight, border: colors.border, fg: colors.text },
  danger: { bg: '#B91C1C', border: colors.red, fg: '#FFFFFF' },
  cyan: { bg: colors.cyanMuted, border: colors.cyan, fg: colors.cyan },
  ghost: { bg: 'transparent', border: 'transparent', fg: colors.textSecondary },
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
        { backgroundColor: palette.bg, borderColor: palette.border },
        blocked && styles.blocked,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : icon ? (
        <Ionicons name={icon} size={size === 'lg' ? 24 : 18} color={palette.fg} />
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
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const SectionTitle: React.FC<{ title: string; trailing?: React.ReactNode }> = ({
  title,
  trailing,
}) => (
  <View style={styles.sectionRow}>
    <Text style={styles.sectionTitle}>{title.toUpperCase()}</Text>
    {trailing}
  </View>
);

/** Shown wherever live data needs a connection first. */
export const ConnectPrompt = React.memo(function ConnectPrompt({
  state,
  launching,
  onConnect,
  onSimulate,
}: {
  state: ObdConnectionState;
  launching: boolean;
  onConnect: () => void;
  onSimulate: () => void;
}) {
  const busy = isObdBusy(state) || launching;
  return (
    <View style={styles.prompt}>
      <Text style={styles.promptTitle}>
        {busy ? 'Connecting…' : state === 'error' ? 'OBD link lost' : 'No bike connected'}
      </Text>
      <Text style={styles.promptBody}>
        {busy
          ? 'Reading the ECU parameter list. This can take a few seconds.'
          : 'Connect your OBD2 adapter with the ignition on, or try the virtual bike.'}
      </Text>
      {!busy && (
        <View style={styles.promptActions}>
          <ActionButton
            label="Connect in Garage"
            icon="bluetooth"
            variant="primary"
            onPress={onConnect}
          />
          <ActionButton
            label="Launch Virtual Scrambler"
            icon="game-controller"
            variant="cyan"
            onPress={onSimulate}
          />
        </View>
      )}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Lean gauge
// ---------------------------------------------------------------------------

const LEAN_LIMIT_DEG = 50;

/** Point on the lean arc; 0° is straight up and positive angles go right. */
function leanPoint(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
}

export const LeanGauge = React.memo(function LeanGauge({
  leanDeg,
  maxLeftDeg,
  maxRightDeg,
  style,
}: {
  leanDeg: number | null;
  maxLeftDeg: number;
  maxRightDeg: number;
  style?: StyleProp<ViewStyle>;
}) {
  const width = 116;
  const height = 78;
  const cx = width / 2;
  const cy = 72;
  const r = 60;
  const shown = Math.max(-LEAN_LIMIT_DEG, Math.min(LEAN_LIMIT_DEG, leanDeg ?? 0));
  const arcStart = leanPoint(cx, cy, r, -LEAN_LIMIT_DEG);
  const arcEnd = leanPoint(cx, cy, r, LEAN_LIMIT_DEG);
  const top = leanPoint(cx, cy, r, 0);
  const tip = leanPoint(cx, cy, r, shown);
  const color = Math.abs(shown) >= 35 ? colors.amber : colors.accent;

  return (
    <View
      style={[styles.leanCard, style]}
      accessible
      accessibilityLabel={`Lean angle ${formatLean(leanDeg)}`}
    >
      <Text style={styles.tileLabel}>LEAN ANGLE</Text>
      <Svg width={width} height={height}>
        <Path
          d={`M ${arcStart.x} ${arcStart.y} A ${r} ${r} 0 0 1 ${arcEnd.x} ${arcEnd.y}`}
          stroke={colors.surfaceHighlight}
          strokeWidth={6}
          strokeLinecap="round"
          fill="none"
        />
        {Math.abs(shown) >= 1 && (
          <Path
            d={`M ${top.x} ${top.y} A ${r} ${r} 0 0 ${shown > 0 ? 1 : 0} ${tip.x} ${tip.y}`}
            stroke={color}
            strokeWidth={6}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {[-45, -30, -15, 0, 15, 30, 45].map((deg) => {
          const outer = leanPoint(cx, cy, r - 6, deg);
          const inner = leanPoint(cx, cy, r - (deg === 0 ? 14 : 10), deg);
          return (
            <Line
              key={deg}
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke={colors.textMuted}
              strokeWidth={1.5}
            />
          );
        })}
        <Line x1={cx} y1={cy} x2={tip.x} y2={tip.y} stroke={colors.text} strokeWidth={2.5} />
        <Circle cx={cx} cy={cy} r={5} fill={colors.text} />
      </Svg>
      <Text style={styles.leanValue}>{formatLean(leanDeg)}</Text>
      <Text style={styles.leanMax} numberOfLines={1}>
        MAX L {Math.round(maxLeftDeg)}° R {Math.round(maxRightDeg)}°
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  blocked: { opacity: 0.45 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pillText: { flex: 1 },
  pillTitle: { color: colors.text, fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  pillDetail: {
    color: colors.textSecondary,
    fontSize: 11,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  buttonLg: { minHeight: 66, borderRadius: radii.lg },
  buttonText: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  buttonTextLg: { fontSize: 16, fontWeight: '900', letterSpacing: 0.4 },
  segments: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm + 1,
    paddingHorizontal: spacing.xs,
  },
  segmentSelected: { backgroundColor: colors.accent },
  segmentText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  segmentTextSelected: { color: colors.textInverse, fontWeight: '900' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
  },
  prompt: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  promptTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
  promptBody: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 4 },
  promptActions: { gap: spacing.sm, marginTop: spacing.md },
  tileLabel: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  leanCard: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
  },
  leanValue: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  leanMax: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
});
