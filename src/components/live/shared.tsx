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
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { AppContextValue } from '@/state/AppContext';
import { OBD_FRESH_MS } from '@/telemetry/sensorFusion';
import { colors, radii, spacing } from '@/theme/colors';
import { body, heading, label as labelText, numeral } from '@/theme/typography';
import {
  AppSettings,
  ObdConnectionState,
  ObdSnapshot,
  SpeedSourcePreference,
  TelemetrySample,
} from '@/types';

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

/**
 * The ECU refreshes faster than the fused 1 Hz sample, so prefer it while it is fresh and the
 * rider has not chosen GPS. Everything else follows the fusion engine's decision.
 */
export function liveSpeedKmh(
  snapshot: ObdSnapshot,
  sample: TelemetrySample | null,
  source: SpeedSourcePreference
): number {
  if (source !== 'gps' && snapshot.connected && snapshot.speedKmh !== null) {
    const readAt = snapshot.rawReadings['010D']?.timestamp ?? snapshot.timestamp;
    if (Date.now() - readAt <= OBD_FRESH_MS) return snapshot.speedKmh;
  }
  return sample?.speedKmh ?? 0;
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
  primary: { bg: colors.accent, fg: colors.textInverse },
  secondary: { bg: colors.fill, fg: colors.text },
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

export const SectionTitle: React.FC<{ title: string; trailing?: React.ReactNode }> = ({
  title,
  trailing,
}) => (
  <View style={styles.sectionRow}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {trailing}
  </View>
);

/** Shown wherever live data needs a connection first. */
export const ConnectPrompt = React.memo(function ConnectPrompt({
  state,
  reconnecting,
  launching,
  onConnect,
  onSimulate,
}: {
  state: ObdConnectionState;
  /** Auto-connect is watching for the last adapter. */
  reconnecting: boolean;
  launching: boolean;
  onConnect: () => void;
  onSimulate: () => void;
}) {
  const busy = isObdBusy(state) || launching;
  return (
    <View style={styles.prompt}>
      <Text style={styles.promptTitle}>
        {busy
          ? 'Connecting…'
          : reconnecting
            ? 'Waiting for your bike'
            : state === 'error'
              ? 'OBD link lost'
              : 'No bike connected'}
      </Text>
      <Text style={styles.promptBody}>
        {busy
          ? 'Reading the ECU parameter list. This can take a few seconds.'
          : reconnecting
            ? 'Turn the ignition on and the adapter connects by itself.'
            : 'Connect your OBD-II adapter with the ignition on, or try the virtual bike.'}
      </Text>
      {!busy && (
        <View style={styles.promptActions}>
          <ActionButton
            label="Open Garage"
            variant="primary"
            onPress={onConnect}
            style={styles.promptAction}
          />
          <ActionButton label="Virtual bike" onPress={onSimulate} style={styles.promptAction} />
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
      <Text style={styles.tileLabel}>Lean</Text>
      <Svg width={width} height={height}>
        <Path
          d={`M ${arcStart.x} ${arcStart.y} A ${r} ${r} 0 0 1 ${arcEnd.x} ${arcEnd.y}`}
          stroke={colors.surfaceHighlight}
          strokeWidth={5}
          strokeLinecap="round"
          fill="none"
        />
        {Math.abs(shown) >= 1 && (
          <Path
            d={`M ${top.x} ${top.y} A ${r} ${r} 0 0 ${shown > 0 ? 1 : 0} ${tip.x} ${tip.y}`}
            stroke={color}
            strokeWidth={5}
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
        Max L{Math.round(maxLeftDeg)}° R{Math.round(maxRightDeg)}°
      </Text>
    </View>
  );
});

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
    borderRadius: radii.pill,
  },
  buttonLg: { minHeight: 60 },
  buttonText: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  buttonTextLg: { fontSize: 15, fontWeight: '800', letterSpacing: 0.3 },
  segments: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    padding: 3,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xs,
  },
  segmentSelected: { backgroundColor: colors.surfaceHighlight },
  segmentText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  segmentTextSelected: { color: colors.accentBright, fontWeight: '700' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  sectionTitle: heading,
  prompt: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.xl },
  promptTitle: heading,
  promptBody: { ...body, marginTop: spacing.xs },
  promptActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  promptAction: { flex: 1 },
  tileLabel: labelText,
  leanCard: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  leanValue: { ...numeral, fontSize: 22 },
  leanMax: { color: colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
});
